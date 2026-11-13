/**
 * Lists (`@penline/list`): bullet, ordered and task lists, nested to any depth. React view of the
 * task item in `@penline/list/react`.
 *
 * Five node plugins, installed together (`lists` holds them all):
 * - `bulletList` (`listItem+`, `<ul>`), `orderedList` (`listItem+`, `data: { start }`, `<ol start>`),
 *   `taskList` (`taskItem+`, `<ul data-type="taskList">`);
 * - `listItem` (`paragraph block*`, `<li>`), `taskItem` (`paragraph block*`, `data: { checked }`,
 *   `<li data-type="taskItem" data-checked?>` holding a disabled checkbox and a `<div>` with the
 *   content). Items are in no group, so they only appear inside their lists.
 *
 * Stable attributes: HTML output as above (`data-checked` is present when checked, absent otherwise);
 * the React task item view adds `data-penline-task-item` and `data-checked` on its root. Every plugin
 * merges `options.HTMLAttributes` first. Parts and hooks of the view are @experimental.
 *
 * Adjacent lists of the same type and data join after every edit (an `appendTransaction` on each
 * list type, in the same undo step): deleting the paragraph between two bullet lists, pasting a list
 * next to one, or `setContent`, leaves one list. An ordered list with another `start` stays a list of
 * its own. The editor's initial content is kept as given. Only the levels an edit changed are looked
 * at, so typing in a large document costs no walk of the whole doc.
 */
import { z } from 'zod'
import {
  comparePoint,
  createId,
  definePlugin,
  getNode,
  isElement,
  isNodeRange,
  isText,
  mergeAttrs,
  nextPath,
  parentPath,
  single,
  toRange,
  type Transaction,
  transformPoint,
  type Command,
  type Data,
  type DeepReadonly,
  type Doc,
  type EditorState,
  type ElementNode,
  type HTMLAttributes,
  type Node,
  type Operation,
  type Path,
  type PluginContext,
  type Point,
  type Registry,
  type SelectionRange,
} from '@penline/core'
import { applyOp, blockAt, blockRange, childrenAt, deepEqualJson, typeAt, validContent, validNode } from '@penline/core/internal'

export const BULLET_LIST = 'bulletList'
export const ORDERED_LIST = 'orderedList'
export const TASK_LIST = 'taskList'
export const LIST_ITEM = 'listItem'
export const TASK_ITEM = 'taskItem'

const LISTS: ReadonlySet<string> = new Set([BULLET_LIST, ORDERED_LIST, TASK_LIST])
const ITEMS: ReadonlySet<string> = new Set([LIST_ITEM, TASK_ITEM])

/** Every list type's plugins take this. */
export interface ListOptions {
  /** Extra attributes merged into the element (`<ul>`, `<ol>` or `<li>`). */
  HTMLAttributes: HTMLAttributes
}

/** The `data` of an ordered list. */
export interface OrderedListData {
  /** The number of the first item (an integer ≥ 0); 1 by default. */
  start: number
}

/** The `data` of a task item. */
export interface TaskItemData {
  checked: boolean
}

type ReadDoc = DeepReadonly<Doc>
type ReadNode = DeepReadonly<Node>
type ReadElement = DeepReadonly<ElementNode>

/** What a per-range step did: the range after it (null when lost), or false when it did nothing. */
type StepResult = SelectionRange | null | false
type Step = (tr: Transaction, range: SelectionRange) => StepResult

const itemTypeOf = (list: string): string => (list === TASK_LIST ? TASK_ITEM : LIST_ITEM)
const caret = (point: Point): SelectionRange => ({ anchor: point, focus: point })
const isCollapsed = (r: SelectionRange): boolean => comparePoint(r.anchor, r.focus) === 0

function elementAt(doc: ReadDoc, path: Path): ReadElement | null {
  try {
    const n = getNode(doc, path)
    return isElement(n) ? n : null
  } catch {
    return null
  }
}

/** The data `type` gets from `data` (validated), or null when its schema rejects it (`rejected` is set). */
function dataFor(tr: Transaction, type: string, data: Data = {}): Data | null {
  const result = tr.registry.validateData(type, data)
  if (result.ok) return result.data
  tr.rejected = result.message
  return null
}

// ---- planning: ops are dry-run on a copy and checked before any reaches the tr ----

/**
 * A sequence of node ops built against a scratch copy of the doc: each op is applied to the copy as
 * it is added, so later ops are written against the doc as it will be then. `ok` turns false at the
 * first op that does not apply.
 */
class Plan {
  doc: Doc
  readonly ops: Operation[] = []
  ok = true

  constructor(doc: ReadDoc) {
    this.doc = doc as Doc
  }

  private push(op: Operation): void {
    if (!this.ok) return
    try {
      this.doc = applyOp(this.doc, op)
      this.ops.push(op)
    } catch {
      this.ok = false
    }
  }

  node(path: Path): ReadElement {
    return getNode(this.doc, path) as ReadElement
  }

  count(path: Path): number {
    return childrenAt(this.doc, path).length
  }

  insert(path: Path, node: ElementNode): void {
    this.push({ type: 'insert_node', path, node })
  }

  move(path: Path, newPath: Path): void {
    this.push({ type: 'move_node', path, newPath })
  }

  remove(path: Path): void {
    if (this.ok) this.push({ type: 'remove_node', path, node: getNode(this.doc, path) as Node })
  }

  split(path: Path, position: number, properties: Partial<ElementNode>): void {
    this.push({ type: 'split_node', path, position, properties })
  }
}

/**
 * Applies `plan` to `tr` when the result is valid: the element (or doc) at `parent` holds valid
 * content, and every child in `[from, to)` is valid with its whole subtree (the plan's changes all
 * sit there). False, with no ops, otherwise. Positions refer to the planned doc.
 */
function commit(tr: Transaction, plan: Plan, parent: Path, from: number, to: number): boolean {
  if (!plan.ok || plan.ops.length === 0) return false
  const { registry } = tr
  const kids = childrenAt(plan.doc, parent)
  if (!validContent(registry, typeAt(plan.doc, parent), kids)) return false
  for (let i = from; i < to; i++) if (!kids[i] || !validNode(kids[i]!, registry)) return false
  for (const op of plan.ops) tr.apply(op)
  return tr.rejected === null
}

/** `range` mapped through `ops` (null when a point was removed). */
function mapThrough(range: SelectionRange, ops: readonly Operation[]): SelectionRange | null {
  let anchor: Point | null = range.anchor
  let focus: Point | null = range.focus
  for (const op of ops) {
    if (op.type === 'set_selection') continue
    if (anchor) anchor = transformPoint(anchor, op)
    if (focus) focus = transformPoint(focus, op)
  }
  return anchor && focus ? { anchor, focus } : null
}

// ---- locating items ----

/** The items `[start, end)` of the list at `list` that a range covers. */
interface ItemRange {
  list: Path
  start: number
  end: number
}

/**
 * The items of the innermost list around the blocks `range` covers: the covered items when the
 * blocks are items of one list, else the item holding them, in the nearest list above. Never
 * crosses an isolating node (a table cell). Null outside any list.
 */
export function itemsAt(doc: ReadDoc, registry: Registry, range: SelectionRange): ItemRange | null {
  let br
  try {
    br = blockRange(doc, registry, range)
  } catch {
    return null
  }
  if (!br) return null
  let { parent, start, end } = br
  while (parent.length > 0) {
    const node = elementAt(doc, parent)
    if (!node) return null
    if (LISTS.has(node.type)) {
      const items = (node.children ?? []).slice(start, end)
      return items.every((n) => isElement(n) && ITEMS.has(n.type)) ? { list: parent, start, end } : null
    }
    if (registry.isIsolating(node.type)) return null
    start = parent[parent.length - 1]!
    end = start + 1
    parent = parentPath(parent)
  }
  return null
}

/** The ids of the items of `found`. */
function itemIds(doc: ReadDoc, found: ItemRange): string[] {
  return childrenAt(doc, found.list)
    .slice(found.start, found.end)
    .map((n) => (n as ReadElement).id)
}

/** Whether the items of `found` were already moved by an earlier range of the same call (recorded in `done`). */
function claim(doc: ReadDoc, found: ItemRange, done: Set<string>): string[] | null {
  const ids = itemIds(doc, found)
  return ids.some((id) => done.has(id)) ? null : ids
}

/** Whether the main range (or any range) is inside a list item. */
function inItem(tr: Transaction): boolean {
  return !!tr.selection && tr.selection.ranges.some((r) => itemsAt(tr.doc, tr.registry, r) !== null)
}

// ---- running steps (runStep semantics) ----

/** Index of the range of the selection that overlaps or touches `target`: the main one if it does, else the first; else main. */
function touchedIndex(ranges: readonly SelectionRange[], main: number, target: SelectionRange): number {
  const t = toRange(target)
  const touches = (r: SelectionRange) => {
    const a = toRange(r)
    return comparePoint(a.start, t.end) <= 0 && comparePoint(t.start, a.end) <= 0
  }
  if (touches(ranges[main]!)) return main
  const i = ranges.findIndex(touches)
  return i >= 0 ? i : main
}

/**
 * Runs a per-range `step` the way the core's editing methods do: with no `range`, at every selection
 * range through `forEachRange` (one tr, one final selection); with `range`, only there (the
 * selection range it touches, else the main one, becomes the result; the others are mapped).
 * Inside a `forEachRange` callback it acts at `range` only and leaves the selection to the run; a
 * call without `range` there throws in dev mode and does nothing otherwise. True when a step did
 * something.
 */
export function runSteps(tr: Transaction, range: SelectionRange | undefined, step: Step): boolean {
  if (tr.inForEachRange) {
    if (!range) {
      if (tr.dev) throw new Error('Inside forEachRange, pass the callback range to list commands')
      return false
    }
    return step(tr, range) !== false
  }
  const sel = tr.selection
  if (!sel) {
    if (!range) return false
    const out = step(tr, range)
    if (out === false) return false
    if (out) tr.setSelection(single(out))
    return true
  }
  let did = false
  const index = range ? touchedIndex(sel.ranges, sel.main, range) : -1
  tr.forEachRange((r, _t, i) => {
    if (range && i !== index) return r
    const out = step(tr, range ?? r)
    if (out === false) return r
    did = true
    return out
  })
  return did
}

// ---- wrap / convert ----

/**
 * Wraps the sibling blocks `range` covers into a new list of `listType` (data `data`), each block into
 * its own item (data `itemData`). False when a block cannot be an item's only child, or the list does
 * not fit there.
 */
function wrapStep(listType: string, data: Data, itemData: Data, done: Set<string>): Step {
  return (tr, r) => {
    const br = blockRange(tr.doc, tr.registry, r)
    if (!br) return false
    const blocks = childrenAt(tr.doc, br.parent).slice(br.start, br.end)
    if (blocks.length === 0 || blocks.some((b) => !isElement(b) || done.has(b.id))) return false
    const itemType = itemTypeOf(listType)
    const plan = new Plan(tr.doc)
    const at = [...br.parent, br.start]
    plan.insert(at, { id: createId(), type: listType, data: structuredClone(data), children: [] })
    blocks.forEach((_, k) => {
      plan.insert([...at, k], { id: createId(), type: itemType, data: structuredClone(itemData), children: [] })
      plan.move([...br.parent, br.start + 1], [...at, k, 0])
    })
    if (!commit(tr, plan, br.parent, br.start, br.start + 1)) return false
    for (const b of blocks) done.add((b as ReadElement).id)
    return mapThrough(r, plan.ops)
  }
}

/**
 * Turns the list holding the items of `found` into a `listType` list (fresh data), converting its
 * items between list and task items when the new list needs the other kind. Nested lists are kept.
 */
function convertList(tr: Transaction, r: SelectionRange, found: ItemRange, listType: string, data: Data, done: Set<string>): StepResult {
  const L = found.list
  const list = elementAt(tr.doc, L)!
  if (done.has(list.id)) return false
  const itemType = itemTypeOf(listType)
  const itemData = dataFor(tr, itemType)
  if (!itemData) return false
  const plan = new Plan(tr.doc)
  const target = nextPath(L)
  plan.insert(target, { id: createId(), type: listType, data: structuredClone(data), children: [] })
  const n = (list.children ?? []).length
  for (let k = 0; k < n; k++) {
    const item = plan.node([...L, 0])
    if (item.type === itemType) {
      plan.move([...L, 0], [...target, k])
      continue
    }
    plan.insert([...target, k], { id: createId(), type: itemType, data: structuredClone(itemData), children: [] })
    const kids = plan.count([...L, 0])
    for (let j = 0; j < kids; j++) plan.move([...L, 0, 0], [...target, k, j])
    plan.remove([...L, 0])
  }
  plan.remove(L)
  const at = L[L.length - 1]!
  if (!commit(tr, plan, parentPath(L), at, at + 1)) return false
  done.add(list.id)
  return mapThrough(r, plan.ops)
}

/**
 * The toggle step for `listType`: lifts the items out of a list of that type, converts a list of
 * another type, or wraps the blocks into a new list.
 */
function toggleStep(listType: string, data: Data, itemData: Data, done: Set<string>): Step {
  const wrap = wrapStep(listType, data, itemData, done)
  const lift = liftStep(done)
  return (tr, r) => {
    const found = itemsAt(tr.doc, tr.registry, r)
    if (!found) return wrap(tr, r)
    const list = elementAt(tr.doc, found.list)!
    if (list.type === listType) return lift(tr, r)
    return convertList(tr, r, found, listType, data, done)
  }
}

/**
 * Toggles a list of `listType` at every range (or only `range`): a range in a list of that type has
 * its items lifted out (`liftListItem`); one in a list of another type converts that innermost list
 * (and its items) to `listType`; any other range has its sibling blocks wrapped into a new list, one
 * item per block. `data` is the list's data for a new or converted list (validated: invalid data sets
 * `rejected` and changes nothing). Valid or no ops; false when nothing changed.
 */
export function toggleList(tr: Transaction, listType: string, data?: Data, range?: SelectionRange): boolean {
  if (!LISTS.has(listType) || !tr.registry.node(listType)) return false
  const listData = dataFor(tr, listType, data)
  const itemData = tr.registry.node(itemTypeOf(listType)) ? dataFor(tr, itemTypeOf(listType)) : null
  if (!listData || !itemData) return false
  return runSteps(tr, range, toggleStep(listType, listData, itemData, new Set()))
}

// ---- sink ----

function sinkStep(done: Set<string>): Step {
  return (tr, r) => {
    const found = itemsAt(tr.doc, tr.registry, r)
    if (!found || found.start === 0) return false
    const ids = claim(tr.doc, found, done)
    if (!ids) return false
    const { list: A, start: s, end: e } = found
    const list = elementAt(tr.doc, A)!
    const prev = [...A, s - 1]
    const plan = new Plan(tr.doc)
    const kids = plan.node(prev).children ?? []
    const last = kids[kids.length - 1]
    let sub: Path
    let base = 0
    if (last && isElement(last) && last.type === list.type) {
      sub = [...prev, kids.length - 1]
      base = (last.children ?? []).length
    } else {
      const data = dataFor(tr, list.type)
      if (!data) return false
      sub = [...prev, kids.length]
      plan.insert(sub, { id: createId(), type: list.type, data, children: [] })
    }
    for (let k = 0; k < e - s; k++) plan.move([...A, s], [...sub, base + k])
    if (!commit(tr, plan, A, s - 1, s)) return false
    for (const id of ids) done.add(id)
    return mapThrough(r, plan.ops)
  }
}

/**
 * Nests the items every range (or only `range`) covers into a sublist at the end of the item before
 * them: the sublist that item already ends with when it is of the same list type, else a new one of
 * that type (fresh data: a nested ordered list starts at 1). No-op on a list's first item. Valid or
 * no ops; false when nothing moved.
 */
export function sinkListItem(tr: Transaction, range?: SelectionRange): boolean {
  return runSteps(tr, range, sinkStep(new Set()))
}

// ---- lift ----

function liftStep(done: Set<string>): Step {
  return (tr, r) => {
    const found = itemsAt(tr.doc, tr.registry, r)
    if (!found) return false
    const ids = claim(tr.doc, found, done)
    if (!ids) return false
    const { list: A, start: s, end: e } = found
    const list = elementAt(tr.doc, A)!
    const n = (list.children ?? []).length
    const I = parentPath(A)
    const owner = I.length > 0 ? elementAt(tr.doc, I) : null
    const plan = new Plan(tr.doc)
    let scope: [Path, number, number]
    if (owner && ITEMS.has(owner.type) && I.length > 0 && LISTS.has(typeAt(tr.doc, parentPath(I)))) {
      // A nested list: the items move after the item holding the list.
      const P = parentPath(I)
      const at = I[I.length - 1]!
      const a = A[A.length - 1]!
      const lastLifted = [...A, e - 1]
      if (e < n) {
        // The items after the lifted ones stay nested, under the last lifted item.
        const data = dataFor(tr, list.type)
        if (!data) return false
        const sub = [...lastLifted, plan.count(lastLifted)]
        plan.insert(sub, { id: createId(), type: list.type, data, children: [] })
        for (let k = 0; k < n - e; k++) plan.move([...A, e], [...sub, k])
      }
      // The blocks of the holding item after the list follow the lifted items, in the last one.
      const trailing = plan.count(I) - (a + 1)
      const base = plan.count(lastLifted)
      for (let k = 0; k < trailing; k++) plan.move([...I, a + 1], [...lastLifted, base + k])
      for (let k = 0; k < e - s; k++) plan.move([...A, s], [...P, at + 1 + k])
      if (plan.ok && plan.count(A) === 0) plan.remove(A)
      scope = [P, at, at + 1 + (e - s)]
    } else {
      // A list in the doc or in another container: the items' blocks replace them, splitting the list.
      const G = I
      const at = A[A.length - 1]!
      const before = childrenAt(tr.doc, G).length
      const half = (): Partial<ElementNode> => ({ id: createId(), type: list.type, data: structuredClone(list.data) as Data })
      if (e < n) plan.split(A, e, half())
      let m = at
      if (s > 0) {
        plan.split(A, s, half())
        m++
      }
      for (let k = 0; k < e - s; k++) {
        const kids = plan.ok ? plan.count([...G, m, 0]) : 0
        for (let j = 0; j < kids; j++) {
          plan.move([...G, m, 0, 0], [...G, m])
          m++
        }
        plan.remove([...G, m, 0])
      }
      plan.remove([...G, m])
      const after = plan.ok ? childrenAt(plan.doc, G).length : before
      scope = [G, at, at + 1 + (after - before)]
    }
    if (!commit(tr, plan, ...scope)) return false
    for (const id of ids) done.add(id)
    return mapThrough(r, plan.ops)
  }
}

/**
 * Lifts the items every range (or only `range`) covers out of their list by one level. In a list
 * nested in an item they move after that item, into the outer list; the items after them, and the
 * holding item's blocks after the list, go into the last lifted item (as in ProseMirror). In a list
 * that is not in an item (a top-level list, one in a quote) the items are unwrapped: their blocks
 * take their place, splitting the list. Valid or no ops; false when nothing moved.
 */
export function liftListItem(tr: Transaction, range?: SelectionRange): boolean {
  return runSteps(tr, range, liftStep(new Set()))
}

// ---- split ----

/** The textblock holding `point` when it is a direct child of a list or task item in a list: its path and the item's. */
function itemTextblock(doc: ReadDoc, registry: Registry, point: Point): { block: Path; item: Path } | null {
  let block: Path | null
  try {
    block = blockAt(doc, registry, point.path, false)
  } catch {
    return null
  }
  if (!block || block.length < 3) return null
  const node = elementAt(doc, block)
  if (!node || !registry.isTextblock(node.type)) return null
  const item = parentPath(block)
  const owner = elementAt(doc, item)
  if (!owner || !ITEMS.has(owner.type) || !LISTS.has(typeAt(doc, parentPath(item)))) return null
  return { block, item }
}

/** Whether the textblock holds no text and no inline element. */
function emptyTextblock(node: ReadElement): boolean {
  return (node.children ?? []).every((c) => isText(c) && c.text === '')
}

function splitStep(done: Set<string>): Step {
  const lift = liftStep(done)
  return (tr, r) => {
    if (isNodeRange(r)) return false
    const start = toRange(r).start
    if (!itemTextblock(tr.doc, tr.registry, start)) return false
    let point = start
    const from = tr.ops.length
    if (!isCollapsed(r)) {
      tr.deleteRange(r)
      point = mapThrough(caret(start), tr.ops.slice(from))?.anchor ?? start
    }
    const deleted = tr.ops.length > from
    const at = itemTextblock(tr.doc, tr.registry, point)
    if (!at) return deleted ? caret(point) : false
    const item = elementAt(tr.doc, at.item)!
    const block = elementAt(tr.doc, at.block)!
    const index = at.block[at.block.length - 1]!
    const kids = (item.children ?? []).length
    // An empty first textblock followed by nothing but sublists lifts the item, sublists included;
    // with other content after it, the item is split as usual.
    const onlyLists = (item.children ?? []).slice(1).every((c) => isElement(c) && LISTS.has(c.type))
    if (emptyTextblock(block) && index === 0 && onlyLists) return lift(tr, caret(point)) || (deleted ? caret(point) : false)
    if (emptyTextblock(block) && index === kids - 1) {
      // An empty last block after other content becomes an item of its own.
      const data = dataFor(tr, item.type, item.type === TASK_ITEM ? { checked: false } : {})
      if (!data) return false
      const plan = new Plan(tr.doc)
      plan.split(at.item, index, { id: createId(), type: item.type, data })
      const i = at.item[at.item.length - 1]!
      if (!commit(tr, plan, parentPath(at.item), i, i + 2)) return deleted ? caret(point) : false
      return mapThrough(caret(point), plan.ops)
    }
    const typesAfter = item.type === TASK_ITEM ? [{ type: TASK_ITEM, data: { checked: false } }, null] : undefined
    const out = tr.split(point, 2, typesAfter)
    if (out) return caret(out)
    return deleted ? caret(point) : false
  }
}

/**
 * Enter in a list item, at every range (or only `range`) whose start is in a textblock directly
 * inside an item: deletes the range, then splits the textblock and its item (`tr.split(point, 2)`;
 * the new task item is unchecked). When the item's first textblock is empty (an empty item, or one
 * holding only sublists after it; other content splits as usual) the item is lifted instead (`liftListItem`); an empty last
 * textblock after other blocks of the item becomes a new item after it. Other ranges are left alone.
 * False when nothing changed.
 */
export function splitListItem(tr: Transaction, range?: SelectionRange): boolean {
  return runSteps(tr, range, splitStep(new Set()))
}

// ---- task items ----

/**
 * The nearest task item at or above `path`, or null. Never crosses a plain list item: a caret in a
 * bullet list nested in a task item is not in that task.
 */
function taskItemAbove(doc: ReadDoc, path: Path): Path | null {
  for (let p = path; p.length > 0; p = parentPath(p)) {
    const node = elementAt(doc, p)
    if (node?.type === TASK_ITEM) return p
    if (node?.type === LIST_ITEM) return null
  }
  return null
}

/**
 * Toggles `checked` on the task item at `path`, or (without `path`) on every task item a range
 * covers (the covered items of a task list, else the nearest task item around the range): all are
 * unchecked when all were checked, else all are checked. The selection is kept. False when there is
 * no task item there.
 */
export function toggleTaskChecked(tr: Transaction, path?: Path): boolean {
  const targets = new Map<string, Path>()
  if (path) {
    const node = elementAt(tr.doc, path)
    if (!node || node.type !== TASK_ITEM) return false
    targets.set(node.id, path)
  } else {
    for (const r of tr.selection?.ranges ?? []) {
      const found = itemsAt(tr.doc, tr.registry, r)
      if (found && elementAt(tr.doc, found.list)?.type === TASK_LIST) {
        for (let i = found.start; i < found.end; i++) {
          const p = [...found.list, i]
          targets.set(elementAt(tr.doc, p)!.id, p)
        }
        continue
      }
      const p = taskItemAbove(tr.doc, r.node ?? toRange(r).start.path)
      if (p) targets.set(elementAt(tr.doc, p)!.id, p)
    }
  }
  if (targets.size === 0) return false
  const all = [...targets.values()].every((p) => elementAt(tr.doc, p)!.data.checked === true)
  for (const p of targets.values()) tr.setNodeData(p, { checked: !all })
  return tr.rejected === null
}

// ---- keys ----

/** Runs `edit` on a fresh tr (origin `command`) and dispatches it when it applied with changes. */
function run(ctx: PluginContext<ListOptions, undefined>, edit: (tr: Transaction) => boolean): boolean {
  const tr = ctx.editor.createTransaction()
  tr.meta.origin = 'command'
  if (!edit(tr) || tr.rejected !== null) return false
  if (tr.ops.length > 0) ctx.editor.dispatch(tr)
  return true
}

/**
 * Enter at every range: a range in an item's textblock splits the item (`splitListItem`), the others
 * get the editor's default split. False, with nothing done, when no range is in an item.
 */
function enter(tr: Transaction): boolean {
  const sel = tr.selection
  if (!sel || !sel.ranges.some((r) => !isNodeRange(r) && itemTextblock(tr.doc, tr.registry, toRange(r).start))) return false
  const step = splitStep(new Set())
  tr.forEachRange((range, t) => {
    const out = step(t, range)
    if (out !== false) return out
    t.splitBlock(range)
  })
  return tr.rejected === null
}

/** Whether `r` is a caret at the very start of the first textblock of an item. */
function atItemStart(tr: Transaction, r: SelectionRange): boolean {
  if (isNodeRange(r) || !isCollapsed(r) || r.anchor.offset !== 0) return false
  const at = itemTextblock(tr.doc, tr.registry, r.anchor)
  if (!at || at.block[at.block.length - 1] !== 0) return false
  const rel = r.anchor.path.slice(at.block.length)
  return rel.length === 1 && rel[0] === 0
}

/**
 * Backspace at every range: a caret at the start of an item's first textblock lifts the item
 * (`liftListItem`: outdent, or unwrap at the top level); the other ranges delete backward as usual.
 * False, with nothing done, when no range is at an item start.
 */
function backspace(tr: Transaction): boolean {
  const sel = tr.selection
  if (!sel || !sel.ranges.some((r) => atItemStart(tr, r))) return false
  const lift = liftStep(new Set())
  tr.forEachRange((range, t) => {
    if (atItemStart(t, range)) {
      const out = lift(t, range)
      if (out !== false) return out
    }
    t.deleteBackward('character', range)
  })
  return tr.rejected === null
}

const itemCommands = () => ({
  /** Tab: nests the items at every range into the previous item (see `sinkListItem`). */
  sinkListItem: (): Command => ({ tr }) => sinkListItem(tr),
  /** Shift-Tab: lifts the items at every range one level (see `liftListItem`). */
  liftListItem: (): Command => ({ tr }) => liftListItem(tr),
  /** Enter: splits the item at every range (see `splitListItem`). */
  splitListItem: (): Command => ({ tr }) => splitListItem(tr),
})

/**
 * The item keys, on both item plugins (whichever is installed handles them). Tab and Shift-Tab are
 * consumed whenever a range is in an item, even when nothing moves, so focus never leaves the editor
 * from a list.
 */
function itemKeymap(ctx: PluginContext<ListOptions, undefined>) {
  return {
    Enter: () => run(ctx, enter),
    Backspace: () => run(ctx, backspace),
    Tab: () => run(ctx, (tr) => sinkListItem(tr) || inItem(tr)),
    'Shift-Tab': () => run(ctx, (tr) => liftListItem(tr) || inItem(tr)),
  }
}

/**
 * `insertParagraph` and `deleteContentBackward` that arrive without a keydown (mobile keyboards)
 * take the Enter and Backspace paths in a list.
 */
function itemBeforeInput(intent: { inputType: string }, ctx: PluginContext<ListOptions, undefined>): boolean {
  if (intent.inputType === 'insertParagraph') return run(ctx, enter)
  if (intent.inputType === 'deleteContentBackward') return run(ctx, backspace)
  return false
}

// ---- input rules ----

/**
 * An input rule handler: at the start of a textblock, removes the typed marker (`range`) and wraps
 * the textblock into a `listType` list. False (nothing done) elsewhere, or when the textblock cannot
 * be wrapped there (the first paragraph of an item).
 */
function wrapRule(tr: Transaction, range: { start: Point; end: Point }, listType: string, data: Data, itemData: Data): boolean {
  const { start } = range
  if (start.offset !== 0 || start.path[start.path.length - 1] !== 0) return false
  const block = blockAt(tr.doc, tr.registry, start.path, false)
  if (!block || block.length !== start.path.length - 1 || !tr.registry.isTextblock(typeAt(tr.doc, block))) return false
  const listData = dataFor(tr, listType, data)
  const items = dataFor(tr, itemTypeOf(listType), itemData)
  if (!listData || !items) return false
  tr.deleteRange({ anchor: range.start, focus: range.end })
  return wrapStep(listType, listData, items, new Set())(tr, caret(start)) !== false
}

// ---- HTML ----

const isCheckbox = (el: Element | null | undefined): el is HTMLInputElement =>
  !!el && el.tagName === 'INPUT' && (el.getAttribute('type') ?? '').toLowerCase() === 'checkbox'

/** The checkbox an `li` starts with: its first element, or the first element of a leading `label`, `p` or `span`. */
function leadingCheckbox(li: Element): HTMLInputElement | null {
  const first = li.firstElementChild
  if (isCheckbox(first)) return first
  if (first && /^(LABEL|P|SPAN)$/.test(first.tagName) && isCheckbox(first.firstElementChild)) return first.firstElementChild
  return null
}

/** Whether an `li` is a task item: `data-type="taskItem"`, a `data-checked` attribute, the class `task-list-item`, or a leading checkbox. */
function isTaskItem(el: Element): boolean {
  return (
    el.getAttribute('data-type') === 'taskItem' ||
    el.hasAttribute('data-checked') ||
    el.classList.contains('task-list-item') ||
    leadingCheckbox(el) !== null
  )
}

function taskChecked(el: Element): boolean {
  const attr = el.getAttribute('data-checked')
  if (attr !== null) return attr !== 'false'
  const box = leadingCheckbox(el)
  return !!box && box.hasAttribute('checked')
}

/**
 * Moves a `ul` / `ol` that sits directly in the list `el` (Google Docs and some other apps write
 * nested lists so) to the end of the `li` before it, or into a new `li` when there is none, as
 * ProseMirror's `normalizeList` does. Run on the parsed DOM before the list's children are read
 * (from the list rules' `getData`), so the nesting survives: a list cannot hold a list directly.
 * Idempotent.
 */
function nestStrayLists(el: Element): void {
  for (const child of [...el.children]) {
    if (child.tagName !== 'UL' && child.tagName !== 'OL') continue
    let prev = child.previousElementSibling
    if (!prev || prev.tagName !== 'LI') {
      prev = el.ownerDocument.createElement('li')
      el.insertBefore(prev, child)
    }
    prev.appendChild(child)
  }
}

/** Whether a `ul` is a task list: `data-type="taskList"`, the class `contains-task-list`, or a first `li` that is a task item. */
function isTaskList(el: Element): boolean {
  if (el.getAttribute('data-type') === 'taskList' || el.classList.contains('contains-task-list')) return true
  const first = [...el.children].find((c) => c.tagName === 'LI')
  return !!first && isTaskItem(first)
}

// ---- plugins ----

const options = { HTMLAttributes: {} } as ListOptions

/** Whether `b` should join into `a`, its previous sibling: two lists of the same type and data. */
const joins = (a: ReadNode | undefined, b: ReadNode | undefined): boolean =>
  !!a && !!b && isElement(a) && isElement(b) && a.type === b.type && LISTS.has(a.type) && deepEqualJson(a.data as Data, b.data as Data)

/**
 * The paths (in `doc`, document order) of the lists to join into their previous sibling: pairs an
 * edit made adjacent, looking only where the children changed since `before`. Unchanged subtrees keep
 * their identity, so at each level the common head and tail are skipped and only the changed middle
 * is checked (its pairs, and the two nodes a removal brought together) and visited: a keystroke in a
 * flat doc compares references down one level, without walking the doc. Two lists that were already
 * neighbours (same ids, adjacent in `before`) are left apart: an edit inside one does not merge them.
 */
function listsToJoin(before: ReadDoc, doc: ReadDoc): Path[] {
  const out: Path[] = []
  const visit = (old: readonly ReadNode[], kids: readonly ReadNode[], base: Path): void => {
    if (old === kids) return
    let head = 0
    while (head < kids.length && head < old.length && kids[head] === old[head]) head++
    let tail = 0
    while (tail < kids.length - head && tail < old.length - head && kids[kids.length - 1 - tail] === old[old.length - 1 - tail]) tail++
    const end = kids.length - tail
    // The old changed middle (and one neighbour on each side) by id, built once per level.
    const oldAt = new Map<string, { node: ReadNode; index: number }>()
    for (let j = Math.max(0, head - 1); j < Math.min(old.length, old.length - tail + 1); j++) {
      const o = old[j]!
      if (isElement(o)) oldAt.set(o.id, { node: o, index: j })
    }
    const oldIndex = (n: ReadNode): number | undefined => (isElement(n) ? oldAt.get(n.id)?.index : undefined)
    for (let i = Math.max(1, head); i <= Math.min(kids.length - 1, end); i++) {
      const a = kids[i - 1]!
      const b = kids[i]!
      if (!joins(a, b)) continue
      const ia = oldIndex(a)
      const ib = oldIndex(b)
      if (ia !== undefined && ib === ia + 1) continue
      out.push([...base, i])
    }
    for (let i = head; i < end; i++) {
      const n = kids[i]!
      if (!isElement(n) || !n.children) continue
      const prev = oldAt.get(n.id)?.node as ReadElement | undefined
      visit(prev?.children ?? [], n.children, [...base, i])
    }
  }
  visit(before.children, doc.children, [])
  return out
}

/** The last scan, shared by the three list types' hooks (they run one after the other on the same states). */
let lastScan: { before: ReadDoc; doc: ReadDoc; paths: Path[] } | null = null

function scan(before: ReadDoc, doc: ReadDoc): Path[] {
  if (lastScan?.before !== before || lastScan.doc !== doc) lastScan = { before, doc, paths: listsToJoin(before, doc) }
  return lastScan.paths
}

/**
 * Joins the lists of `type` that the committed trs made adjacent to a list of the same type and data
 * (the `appendTransaction` of each list type): an ordered list with another `start` stays a list of
 * its own. Undo and redo are left as they are (they restore states that were already joined). The
 * editor's initial content is not changed; `setContent` is.
 */
function joinAdjacent(type: string) {
  return (
    trs: Transaction[],
    oldState: { doc: ReadDoc },
    newState: EditorState,
    ctx: PluginContext<ListOptions, undefined>,
  ): Transaction | null => {
    if (!trs.some((t) => t.docChanged && t.meta.origin !== 'history')) return null
    const paths = scan(oldState.doc, newState.doc).filter((p) => typeAt(newState.doc, p) === type)
    if (paths.length === 0) return null
    // `newState` is the editor's state by now, so the editor's tr starts from it.
    const tr = ctx.editor.createTransaction()
    // Last first: a join only moves the nodes after it (and the joined list's own subtree).
    for (const path of paths.reverse()) tr.join(path)
    return tr.ops.length > 0 ? tr : null
  }
}

/** Bullet list: `<ul>` of list items. Input rules `- ` and `* `; `Mod-Shift-8` toggles it. */
export const bulletList = definePlugin({
  name: BULLET_LIST,
  priority: 120,
  node: { kind: 'block', content: 'listItem+' },
  options,
  commands: () => ({
    /** Wraps the blocks at every range into a bullet list, lifts them out of one, or converts another list (see `toggleList`). */
    toggleBulletList: (): Command => ({ tr }) => toggleList(tr, BULLET_LIST) && tr.rejected === null,
  }),
  keymap: (ctx) => ({ 'Mod-Shift-8': () => ctx.commands.toggleBulletList() }),
  inputRules: [{ match: /^[-*] $/, handler: (_ctx, _m, range, tr) => wrapRule(tr, range, BULLET_LIST, {}, {}) }],
  appendTransaction: joinAdjacent(BULLET_LIST),
  parseHTML: [
    {
      tag: 'ul',
      getData: (el) => {
        nestStrayLists(el)
        return isTaskList(el) ? false : {}
      },
    },
  ],
  renderHTML: (_node, { options }) => ['ul', mergeAttrs(options.HTMLAttributes, {}), 0],
})

/** Ordered list: `<ol start>` of list items, `data: { start }`. Input rule `1. ` (any number: the list starts there); `Mod-Shift-7`. */
export const orderedList = definePlugin({
  name: ORDERED_LIST,
  priority: 120,
  node: { kind: 'block', content: 'listItem+' },
  data: z.object({ start: z.number().int().min(0).default(1) }),
  options,
  commands: () => ({
    /** Like `toggleBulletList`, for an ordered list starting at `start` (default 1). */
    toggleOrderedList:
      (start?: number): Command =>
      ({ tr }) =>
        toggleList(tr, ORDERED_LIST, start === undefined ? {} : { start }) && tr.rejected === null,
  }),
  keymap: (ctx) => ({ 'Mod-Shift-7': () => ctx.commands.toggleOrderedList() }),
  inputRules: [
    {
      match: /^(\d{1,9})\. $/,
      handler: (_ctx, m, range, tr) => wrapRule(tr, range, ORDERED_LIST, { start: Number(m[1]) }, {}),
    },
  ],
  appendTransaction: joinAdjacent(ORDERED_LIST),
  parseHTML: [
    {
      tag: 'ol',
      getData: (el): Data => {
        nestStrayLists(el)
        const n = Number.parseInt(el.getAttribute('start') ?? '', 10)
        return { start: Number.isInteger(n) && n >= 0 ? n : 1 }
      },
    },
  ],
  renderHTML: (node, { options }) => [
    'ol',
    mergeAttrs(options.HTMLAttributes, {
      start: typeof node.data.start === 'number' && node.data.start !== 1 ? node.data.start : undefined,
    }),
    0,
  ],
})

/** Task list: `<ul data-type="taskList">` of task items. Input rules `[ ] ` and `[x] `; `Mod-Shift-9`. */
export const taskList = definePlugin({
  name: TASK_LIST,
  priority: 120,
  node: { kind: 'block', content: 'taskItem+' },
  options,
  commands: () => ({
    /** Like `toggleBulletList`, for a task list (new items unchecked). */
    toggleTaskList: (): Command => ({ tr }) => toggleList(tr, TASK_LIST) && tr.rejected === null,
  }),
  keymap: (ctx) => ({ 'Mod-Shift-9': () => ctx.commands.toggleTaskList() }),
  inputRules: [
    {
      match: /^\[( |x|X)\] $/,
      handler: (_ctx, m, range, tr) => wrapRule(tr, range, TASK_LIST, {}, { checked: m[1] !== ' ' }),
    },
  ],
  appendTransaction: joinAdjacent(TASK_LIST),
  parseHTML: [
    {
      tag: 'ul',
      priority: 60,
      getData: (el) => {
        nestStrayLists(el)
        return isTaskList(el) ? {} : false
      },
    },
  ],
  renderHTML: (_node, { options }) => ['ul', mergeAttrs(options.HTMLAttributes, { 'data-type': 'taskList' }), 0],
})

/**
 * List item (`<li>`): a paragraph first, then any blocks (a nested list). Keys, in any list or task
 * item: Enter splits the item (`splitListItem`; in an empty item it lifts it), Backspace at the start
 * of the item's first textblock lifts it (`liftListItem`), Tab sinks it (`sinkListItem`), Shift-Tab
 * lifts it. Priority 120: above the core's generic keys, below the code block's (150), so a code
 * block inside an item keeps its Enter and Tab.
 */
export const listItem = definePlugin({
  name: LIST_ITEM,
  priority: 120,
  node: { kind: 'block', content: 'paragraph block*', group: [] },
  options,
  commands: itemCommands,
  keymap: itemKeymap,
  onBeforeInput: itemBeforeInput,
  parseHTML: [{ tag: 'li', getData: (el) => (isTaskItem(el) ? false : {}) }],
  renderHTML: (_node, { options }) => ['li', mergeAttrs(options.HTMLAttributes, {}), 0],
})

/**
 * Task item: a list item with `data: { checked }`. HTML: `<li data-type="taskItem" data-checked?>`
 * with a non-editable, disabled checkbox (in a `label`) and the content in a `<div>`; the React view
 * (`@penline/list/react`) makes the checkbox clickable. Same keys as `listItem`, plus `Mod-Enter`
 * (`toggleTaskChecked` at the caret; a code block inside the item keeps its own `Mod-Enter`).
 */
export const taskItem = definePlugin({
  name: TASK_ITEM,
  priority: 120,
  node: { kind: 'block', content: 'paragraph block*', group: [] },
  data: z.object({ checked: z.boolean().default(false) }),
  options,
  commands: () => ({
    ...itemCommands(),
    /** Toggles `checked` on the task item at `path`, else on the task items at every range (see `toggleTaskChecked`). */
    toggleTaskChecked:
      (path?: Path): Command =>
      ({ tr }) =>
        toggleTaskChecked(tr, path),
  }),
  // Mod-Enter checks / unchecks the task item at the caret: the checkbox is reachable without a pointer.
  keymap: (ctx) => ({ ...itemKeymap(ctx), 'Mod-Enter': () => ctx.commands.toggleTaskChecked() }),
  onBeforeInput: itemBeforeInput,
  parseHTML: [{ tag: 'li', priority: 60, getData: (el): Data | false => (isTaskItem(el) ? { checked: taskChecked(el) } : false) }],
  renderHTML: (node, { options }) => [
    'li',
    mergeAttrs(options.HTMLAttributes, { 'data-type': 'taskItem', 'data-checked': node.data.checked ? '' : undefined }),
    ['label', { contenteditable: 'false' }, ['input', { type: 'checkbox', checked: node.data.checked ? '' : undefined, disabled: '' }]],
    ['div', 0],
  ],
})

/** All five list plugins, in the order to install them. */
export const lists = [bulletList, orderedList, taskList, listItem, taskItem] as const
