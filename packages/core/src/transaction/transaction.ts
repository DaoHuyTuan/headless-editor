import { createId } from '../model/id'
import { cloneJson, getNode, isElement, isText } from '../model/node'
import { isOpaqueAt, nearestEditablePoint, nodeSelection } from '../model/editable'
import { createSelection, selectionEquals } from '../model/selection'
import type { Data, DeepReadonly, Doc, ElementNode, Mark, Node, Path, Point, Range, Selection, SelectionRange, TextNode } from '../model/types'
import { applyOp } from '../ops/apply'
import { transformPath, transformRange, transformSelection } from '../ops/transform'
import type { Operation } from '../ops/types'
import type { Registry } from '../plugin/registry'
import type { EditorState } from '../state'
import * as fragmentEdit from './fragment'
import type { Fragment } from './fragment'
import * as markEdit from './marks'
import * as sliceEdit from './slice'
import type { Slice } from './slice'
import * as structureEdit from './structure'
import { forEachRange, inForEachRange, mapRun, selectionLock } from './ranges'
import type { RangeStep } from './ranges'
import * as textEdit from './text'
import { recordTouched } from './touched'
import type { DeleteUnit } from './text'

export interface TransactionMeta {
  origin?: 'input' | 'paste' | 'command' | 'history' | 'plugin' | 'selection' | 'load'
  addToHistory?: boolean
  inputType?: string
  /**
   * Set by the Editor on every `appendTransaction` tr whose root was an undo/redo (`'history'`) or
   * was recorded in history (`'record'`): history joins it to that entry instead of recording it.
   * Editor-only: plugins must not write it (use `historyJoin` to join a step).
   */
  appendedTo?: 'history' | 'record'
  /**
   * Joins this recorded tr to the undo step with this id (`historyStepId(editor)`) when that step is
   * still on top of the undo stack; otherwise (another step landed meanwhile, or null) the tr records
   * a step of its own. Either way the step is closed to typing groups and the redo stack is cleared.
   * `editor.joinHistory(fn)` sets it on the trs `fn` dispatches. Ignored on undo/redo trs, trs with
   * `addToHistory: false` and appended trs (which follow their root).
   */
  historyJoin?: number | null
  [k: string]: unknown
}

/** Fills in missing id/data/marks, recursively. */
function normalizeNode(node: ElementNode | TextNode): Node {
  if (isText(node)) return { ...node, marks: node.marks ?? [] }
  const out: ElementNode = { ...node, id: node.id ?? createId(), data: node.data ?? {} }
  if (node.children) out.children = node.children.map(normalizeNode)
  return out
}

export class Transaction {
  readonly before: EditorState
  readonly registry: Registry
  readonly ops: Operation[] = []
  readonly meta: TransactionMeta = {}
  rejected: string | null = null
  /** Dev mode (the editor's `dev` option): misuse that would otherwise be tolerated throws. */
  readonly dev: boolean

  private _doc: Doc
  private _selection: Selection | null
  private _storedMarks: Mark[] | null

  constructor(state: EditorState, registry: Registry, options: { dev?: boolean } = {}) {
    this.before = state
    this.registry = registry
    this.dev = options.dev ?? false
    // Operations never mutate a doc (they copy along the changed path), so sharing it is safe.
    this._doc = state.doc as Doc
    this._selection = state.selection
    this._storedMarks = state.storedMarks
  }

  /** The doc as edited so far, read-only: change it with this transaction's methods or `apply`. */
  get doc(): DeepReadonly<Doc> {
    return this._doc
  }
  get selection(): Selection | null {
    return this._selection
  }
  get storedMarks(): Mark[] | null {
    return this._storedMarks
  }
  get docChanged(): boolean {
    return this.ops.some((op) => op.type !== 'set_selection')
  }
  /** True while a `forEachRange` callback runs. */
  get inForEachRange(): boolean {
    return inForEachRange(this)
  }

  /**
   * Runs `fn` once per selection range, in document order, on this tr; each range is mapped through
   * the ops added before its call. The selection becomes the returned ranges (null drops one),
   * normalized, with `main` kept on its range. Stored marks survive the per-range selection moves.
   * See `forEachRange` in `./ranges`.
   */
  forEachRange(fn: RangeStep): this {
    forEachRange(this, fn)
    return this
  }

  apply(op: Operation): this {
    if (op.type === 'set_selection') {
      this._selection = op.selection
    } else {
      recordTouched(this, this._doc, op)
      this._doc = applyOp(this._doc, op)
      if (this._selection) this._selection = this.mapSelection(this._selection, op)
      mapRun(this, op)
    }
    this.ops.push(op)
    return this
  }

  /**
   * `sel` mapped through `op` (just applied), every range on its own. Live-edit re-homing lives here;
   * `transformSelection` only maps and drops. With several ranges, a range that can't be mapped (a
   * point's text was removed) becomes a caret at the nearest editable point of the new doc
   * (`nearestEditablePoint` at the removed path), even when every range was lost; it is dropped only
   * if there is none, and the selection is null only when no range is left. A single range keeps the
   * plain rule: null when it can't be mapped, except a node range whose node survives (only its
   * caret's text went): it becomes that node's `nodeSelection` again. (Several ranges never hold a
   * node range.)
   */
  private mapSelection(sel: Selection, op: Operation): Selection | null {
    if (sel.ranges.length === 1) {
      const out = transformSelection(sel, op)
      const node = !out && sel.ranges[0]!.node ? transformPath(sel.ranges[0]!.node, op) : null
      if (!node || !isOpaqueAt(this._doc, this.registry, node)) return out
      try {
        return nodeSelection(this._doc, this.registry, node)
      } catch {
        return null // no editable text left to anchor it
      }
    }
    let target: Point | null | undefined
    const rehome = () => {
      if (target === undefined)
        target = op.type === 'remove_node' ? nearestEditablePoint(this._doc, this.registry, op.path) : null
      return target
    }
    const out: SelectionRange[] = []
    let main = 0
    sel.ranges.forEach((range, i) => {
      let next = transformRange(range, op)
      if (!next) {
        // Collapsed at the re-homed point, so a half-lost range does not stretch across blocks.
        const at = rehome()
        if (!at) return
        next = { anchor: at, focus: at }
      }
      if (i <= sel.main) main = out.length
      out.push(next)
    })
    return out.length === 0 ? null : createSelection(out, main)
  }

  /**
   * Normalizes `sel` (`createSelection`: sorted, colliding ranges merged, `main` kept on its range).
   * No-op when equal to the current selection (every range's anchor, focus and `node`, and `main` compared).
   */
  setSelection(sel: Selection | null): this {
    const lock = this.dev ? selectionLock(this) : null
    if (lock) throw new Error(lock)
    if (sel) sel = createSelection(sel.ranges, sel.main)
    // A node range must name an opaque element (an atom or unknown type): a bug in dev mode.
    if (this.dev && sel)
      for (const r of sel.ranges)
        if (r.node && !isOpaqueAt(this._doc, this.registry, r.node))
          throw new Error(`setSelection: the node [${r.node}] is not an opaque element`)
    if (selectionEquals(sel, this._selection)) return this
    this.apply({ type: 'set_selection', selection: sel, prevSelection: this._selection })
    this._storedMarks = null
    return this
  }

  setStoredMarks(marks: Mark[] | null): this {
    this._storedMarks = marks
    return this
  }

  setMeta(key: string, value: unknown): this {
    this.meta[key] = value
    return this
  }

  /**
   * Inserts `node`, validating the data of every element in its subtree (registered types only:
   * unknown types and their subtrees pass unchanged, so loading stays lossless). The first failure sets `rejected` and emits
   * nothing; validated output (e.g. defaults) is what gets stored.
   */
  insertNode(path: Path, node: ElementNode | TextNode): this {
    const normalized = normalizeNode(node)
    const checked = this.validateSubtree(normalized)
    if (checked === null) return this
    return this.apply({ type: 'insert_node', path, node: checked })
  }

  /** The node with validated data throughout, or null (and `rejected` set) at the first invalid element. */
  private validateSubtree(node: Node): Node | null {
    // Unknown types are opaque: like `coerceDoc`, nothing below them is validated.
    if (isText(node) || !this.registry.node(node.type)) return node
    const result = this.registry.validateData(node.type, node.data)
    if (!result.ok) {
      this.rejected = result.message
      return null
    }
    // A copy: the caller's object (returned as is by a schemaless validator) never enters the doc.
    const out: ElementNode = { ...node, data: cloneJson(result.data) }
    if (node.children) {
      const children: Node[] = []
      for (const child of node.children) {
        const checked = this.validateSubtree(child)
        if (checked === null) return null
        children.push(checked)
      }
      out.children = children
    }
    return out
  }

  removeNode(path: Path): this {
    return this.apply({ type: 'remove_node', path, node: getNode(this._doc, path) as Node })
  }

  /**
   * Deletes every selection range and inserts `text` there; each caret ends after its insert. With
   * `at`, only there: the range it touches (else the main one) becomes the caret after the insert,
   * the other ranges are mapped. Inside `forEachRange`, pass the callback's range.
   */
  insertText(text: string, at?: SelectionRange | Range): this {
    textEdit.insertText(this, text, at)
    return this
  }

  /**
   * Deletes `range` (default: every selection range), merging across blocks; the caret ends at its
   * start. With `range`, the other selection ranges are mapped (as for `insertText` with `at`).
   */
  deleteRange(range?: SelectionRange | Range): this {
    textEdit.deleteRange(this, range)
    return this
  }

  /**
   * Deletes one `unit` before every caret (a non-empty range is deleted instead); with `at`, only
   * there. With several ranges, a caret next to an opaque block does nothing for this press (with one,
   * the block is node-selected).
   */
  deleteBackward(unit: DeleteUnit = 'character', at?: SelectionRange | Range): this {
    textEdit.deleteBackward(this, unit, at)
    return this
  }

  /** As `deleteBackward`, after every caret. */
  deleteForward(unit: DeleteUnit = 'character', at?: SelectionRange | Range): this {
    textEdit.deleteForward(this, unit, at)
    return this
  }

  /**
   * Inserts the block-level `node` at every selection range (replacing a selected node or an empty
   * block, else before/after/splitting the caret's block); the first copy keeps the caller's ids, the
   * copies at the other ranges get fresh ids. Each
   * caret ends in the editable text after its node. With `at`, only there. Invalid data leaves the tr
   * `rejected`.
   */
  insertBlockNode(node: ElementNode, at?: SelectionRange | Range): this {
    textEdit.insertBlockNode(this, node, at)
    return this
  }

  /**
   * Inserts the inline element `node` (e.g. an inline atom) at every selection range, replacing the
   * range; each caret ends right after its copy, and every copy gets fresh ids where they already
   * exist in the doc. A caret in a text-only block gets nothing; a type that is not a registered
   * inline type does nothing; invalid data leaves the tr `rejected`. It takes no range: inside a
   * `forEachRange` callback it throws in dev mode.
   */
  insertInlineNode(node: ElementNode): this {
    fragmentEdit.insertInlineNode(this, node)
    return this
  }

  /**
   * Splits the block at every caret (after deleting each range); each caret ends at the start of its
   * new block. With `at`, only there.
   */
  splitBlock(at?: SelectionRange | Range): this {
    textEdit.splitBlock(this, at)
    return this
  }

  /**
   * Deletes every selection range and inserts `fragment` at each, giving inserted elements fresh ids
   * where theirs already exist (so every copy has its own); each caret ends after its inserted
   * content. With `at`, only there. A node selection (without `at`) is replaced in place: the content
   * goes where the node was. Inside a `forEachRange` callback `at` is required: pass the callback's
   * range (a call without one throws in dev mode).
   */
  insertFragment(fragment: Fragment, at?: SelectionRange | Range): this {
    fragmentEdit.insertFragment(this, fragment, at)
    return this
  }

  /**
   * The slice of `range` (default: the main selection range; a node range gives its node): its
   * content below the deepest node holding both ends, and how many block levels are cut open at each
   * end (spec §5.4). Acts on the main range on purpose: a slice is one piece of content.
   */
  getSlice(range?: Range): Slice {
    return sliceEdit.getSlice(this, range)
  }

  /**
   * Deletes every selection range (or only `range`) and fits `slice` there: open ends merge into the
   * textblock at the caret when their open nodes line up with its ancestors, whole nodes go where the
   * content match accepts them, wrapped or unwrapped as needed (list items pasted into a root
   * paragraph become a list). `insertFragment(f)` is this with a fragment's open depths. False, with
   * no ops at that range, when the slice fits nowhere there. Inside a `forEachRange` callback pass
   * the callback's range.
   */
  insertSlice(slice: Slice, range?: SelectionRange): boolean {
    return sliceEdit.insertSlice(this, slice, range)
  }

  /**
   * Adds `mark` over `range` (default: every selection range; carets update the stored marks); a
   * same-type mark with other data is replaced. Inside a `forEachRange` callback, pass the callback's range.
   */
  addMark(mark: Mark, range?: SelectionRange | Range): this {
    markEdit.addMark(this, mark, range)
    return this
  }

  /**
   * Removes marks of `type` over `range` (default: every selection range; carets update the stored
   * marks). Inside a `forEachRange` callback, pass the callback's range.
   */
  removeMark(type: string, range?: SelectionRange | Range): this {
    markEdit.removeMark(this, type, range)
    return this
  }

  /**
   * Removes the mark if active on every selection range, else adds it at every range; carets toggle
   * the stored marks. It takes no range: inside a `forEachRange` callback, use `addMark`/`removeMark`
   * with the callback's range instead (a `toggleMark` there throws in dev mode).
   */
  toggleMark(type: string, data?: Data): this {
    markEdit.toggleMark(this, type, data)
    return this
  }

  /**
   * Wraps the blocks of every selection range (or only `range`) into `type` with `data`, adding the
   * inner wrappers the schema needs (a paragraph wrapped in a list gets a list item). Returns whether
   * anything changed: false, with no ops, when the schema does not allow it (see `./structure`).
   */
  wrap(type: string, data?: Data, range?: SelectionRange): boolean {
    return structureEdit.wrap(this, type, data, range)
  }

  /**
   * Moves the blocks of every selection range (or only `range`) out of their container into its
   * parent, splitting the container around them and removing it when left empty. False, with no
   * ops, when the result would not be valid (`liftTarget`).
   */
  lift(range?: SelectionRange): boolean {
    return structureEdit.lift(this, range)
  }

  /**
   * Changes the textblocks of every selection range (or only `range`) to the textblock `type` with
   * `data`, keeping their children (marks `type` does not allow are removed). False, with no ops,
   * when no textblock changed.
   */
  setBlockType(type: string, data?: Data, range?: SelectionRange): boolean {
    return structureEdit.setBlockType(this, type, data, range)
  }

  /**
   * Splits the textblock at `point` and its `depth - 1` nearest ancestors; `typesAfter` (outermost
   * first) gives the new nodes' types, a null entry keeping the split node's. Returns the start of
   * the new innermost block, or null with no ops when the result would not be valid. Ranges are
   * mapped through the split; the selection is not set.
   */
  split(point: Point, depth = 1, typesAfter?: ({ type: string; data?: Data } | null)[]): Point | null {
    return structureEdit.split(this, point, depth, typesAfter)
  }

  /** Joins the node at `path` into its previous sibling. False, with no ops, when they are not compatible. */
  join(path: Path): boolean {
    return structureEdit.join(this, path)
  }

  setNodeData(path: Path, partial: Data): this {
    const node = getNode(this._doc, path)
    if (!isElement(node)) throw new Error(`Expected an element at [${path}]`)
    const result = this.registry.validateData(node.type, { ...node.data, ...partial })
    if (!result.ok) {
      this.rejected = result.message
      return this
    }
    return this.apply({ type: 'set_node_data', path, data: cloneJson(result.data), prevData: node.data as Data })
  }
}
