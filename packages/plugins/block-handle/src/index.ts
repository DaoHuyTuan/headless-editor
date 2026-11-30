/**
 * Block handle (`@penline/block-handle`): a behaviour-only plugin (no node) that tracks the block a
 * handle is shown for (the one under the pointer, or the caret's), moves blocks by pointer drag and
 * by keyboard (`Mod-Shift-ArrowUp` / `Mod-Shift-ArrowDown`), and fires an extension point when the
 * handle is activated (`storage.blockHandle.onActivate`). The plugin name is `blockHandle`. The React
 * handle and drop indicator are in `@penline/block-handle/react`.
 *
 * Moves are `move_node` ops (plus the `remove_node` of a container the move empties) on one tr: one
 * undo step, ids kept, a valid result or no ops. Dragging uses pointer events, never native HTML5
 * drag and drop.
 */
import {
  comparePath,
  definePlugin,
  findPathById,
  isAncestorPath,
  isElement,
  mainRange,
  nodeSelection,
  single,
  toRange,
  type AnyPlugin,
  type Command,
  type DeepReadonly,
  type Doc,
  type Editor,
  type EditorState,
  type ElementNode,
  type Node,
  type Path,
  type Registry,
  type Transaction,
} from '@penline/core'
import {
  childrenAt,
  editableTextEntries,
  fits,
  isBlock,
  isContainer,
  isOpaque,
  matchChild,
  repeatedTypes,
  transformPath,
  typeAt,
  type ContentMatch,
  type EditorView,
} from '@penline/core/internal'

type AnyEditor = Editor<readonly AnyPlugin[]>
type ReadDoc = DeepReadonly<Doc>
type ReadNode = DeepReadonly<Node>
type ReadEl = DeepReadonly<ElementNode>

const NAME = 'blockHandle'

/** The attribute of the handle element (`@penline/block-handle/react` renders it). */
export const HANDLE_ATTR = 'data-penline-block-handle'

/** A block: its id (which survives edits) and its path in the current doc. */
export interface BlockRef {
  id: string
  path: Path
}

/** A drop position: before child `index` of the element (or doc, `[]`) at `parent`. */
export interface DropTarget {
  parent: Path
  index: number
}

/** A drag in progress: the moved blocks (siblings, in order) and where they would land (null: nowhere). */
export interface DragState {
  blocks: BlockRef[]
  target: DropTarget | null
}

/**
 * The handle's state (`storage.blockHandle.getState()`, with `subscribe`). It lives in the plugin's
 * storage, not in the editor state: a hover change dispatches no transaction.
 */
export interface BlockHandleState {
  /** The block the handle is shown for; null when hidden. */
  hover: BlockRef | null
  dragging: DragState | null
  /**
   * Why `hover` is what it is: `'pointer'` (the block under the pointer), `'caret'` (the caret's block,
   * for keyboard users), `'hidden'` (typing or composing hid it, until the pointer or the caret moves), or null.
   */
  via: 'pointer' | 'caret' | 'hidden' | null
  /** Whether an activation listener is registered (activation opens something: `aria-haspopup`). */
  popup: boolean
}

/** A keyboard move that applied (for announcements). */
export interface KeyboardMoveEvent {
  /** The moved blocks, at their new paths. */
  blocks: BlockRef[]
  /** Their types, in order. */
  types: string[]
  dir: 'up' | 'down'
}

/** What an activation listener gets. */
export interface ActivateEvent {
  editor: AnyEditor
  block: BlockRef
  /** Viewport rect of the handle (to position a menu at), or null when unknown. */
  anchor: DOMRect | null
  source: 'pointer' | 'keyboard'
}

export type ActivateListener = (event: ActivateEvent) => void

/** Whether the element at `path` gets a handle (replaces `isHandleBlock`'s default rule). */
export type BlockFilter = (node: DeepReadonly<ElementNode>, path: Path, editor: AnyEditor) => boolean

export interface BlockHandleOptions {
  /** Which blocks get a handle. Default null: the rule of `isHandleBlock`. Only element blocks are asked. */
  filter: BlockFilter | null
  /** How far (px) the pointer moves from the press before a drag starts. Default 4. */
  dragThreshold: number
  /** Scrolling while dragging near the edges of the editor's scroll container. Default true (12 px per frame, 40 px edges). */
  autoScroll: boolean | { speed?: number; edge?: number }
  /** Binds `Mod-Shift-ArrowUp` / `Mod-Shift-ArrowDown` to `moveBlockUp` / `moveBlockDown`. Default true. */
  keyboard: boolean
  /** How far (px) left of the editor root the pointer still hovers a block (where the handle sits). Default 48. */
  hoverMargin: number
  /**
   * The key that moves the focus to the handle of the caret's block (`focusHandle`), or false.
   * Default `'Alt-F10'` (the toolbar shortcut of the ARIA practices).
   */
  focusKey: string | false
}

export interface BlockHandleStorage {
  /** The current state (a new object on each change). */
  getState(): BlockHandleState
  /** Calls `listener` after each state change; returns its remover (for `useSyncExternalStore`). */
  subscribe(listener: () => void): () => void
  /**
   * Registers an activation listener (a click, Enter or Space on the handle); returns its remover.
   * While any is registered, activation calls them instead of selecting the block (and `popup` is
   * true). Plugins register in their `onMount` and return the remover.
   */
  onActivate(listener: ActivateListener): () => void
  /**
   * Activates the handle of `block`: calls the listeners (one that throws is reported with
   * `console.error` and the others still run), or, when there is none, selects the block
   * (`selectBlock`) and focuses the view. `source` defaults to `'pointer'`, `anchor` to null.
   */
  activate(block: BlockRef, info?: { anchor?: DOMRect | null; source?: 'pointer' | 'keyboard' }): void
  /** Shows the handle for `block` (as if the pointer were on it), or hides it (null). */
  setHover(block: BlockRef | null): void
  /**
   * Shows the handle of the caret's block (of `block` when given, found by id when its path is stale)
   * and asks the views (`onFocusRequest`) to focus it. False when there is no such block or no
   * listener focused a handle. Bound to the `focusKey` option (without `block`).
   */
  focusHandle(block?: BlockRef): boolean
  /**
   * Called when `focusHandle` asks for the focus; returns its remover. A listener returns true when it
   * gave the focus to a handle (the React handle listens). `focusHandle` is true only then.
   */
  onFocusRequest(listener: () => boolean | void): () => void
  /**
   * Moves `block` one step up or down (the `moveBlockUp` / `moveBlockDown` rule for that block, not
   * the selection), as the arrow keys on a focused handle do. False with no ops when it cannot move.
   */
  moveHandleBlock(block: BlockRef, dir: 'up' | 'down'): boolean
  /** Called after each keyboard move that applied (the shortcuts, the arrows on the handle); returns its remover. */
  onKeyboardMove(listener: (event: KeyboardMoveEvent) => void): () => void
  /**
   * Starts tracking a press on the handle of `block` (call it from the handle's `pointerdown`). Past
   * `dragThreshold` it becomes a drag: the target follows the pointer (`targetAt`), Escape cancels,
   * the release drops (`moveBlock`) and focuses the view. A release before that activates the block
   * (`source: 'pointer'`, `anchor` from `info.anchor`). No-op while the editor is not mounted.
   */
  beginPointer(
    block: BlockRef,
    event: { clientX: number; clientY: number; pointerId?: number; target?: EventTarget | null },
    info?: { anchor?: () => DOMRect | null },
  ): void
  /** Cancels the press or drag in progress (no ops). */
  cancelDrag(): void
  /** Called with the pointer position on every pointer move of a drag; returns its remover. */
  onDragMove(listener: (pointer: { x: number; y: number }) => void): () => void
}

/** Where an indicator line goes (viewport coordinates). */
export interface IndicatorLine {
  left: number
  top: number
  width: number
}

// --- tree helpers ---

const samePath = (a: Path, b: Path) => a.length === b.length && a.every((x, i) => x === b[i])
const parentOf = (path: Path) => path.slice(0, -1)
const lastOf = (path: Path) => path[path.length - 1]!
const withinOrSame = (outer: Path, path: Path) => samePath(outer, path) || isAncestorPath(outer, path)

/** The node at `path` (the doc at `[]`), or null when there is none. */
function nodeAt(doc: ReadDoc, path: Path): ReadNode | ReadDoc | null {
  let cur: ReadNode | ReadDoc = doc
  for (const i of path) {
    const kids: readonly ReadNode[] | undefined = isElement(cur as ReadNode) || cur === doc ? (cur as ReadEl).children : undefined
    const next: ReadNode | undefined = kids?.[i]
    if (!next) return null
    cur = next
  }
  return cur
}

function elementAt(doc: ReadDoc, path: Path): ReadEl | null {
  if (path.length === 0) return null
  const n = nodeAt(doc, path)
  return n && isElement(n as ReadNode) ? (n as ReadEl) : null
}

/** The editor's handle filter (null: the default rule); null too for an editor without this plugin. */
function filterOf(editor: AnyEditor): BlockFilter | null {
  try {
    return editor.getPluginOptions<BlockHandleOptions>(NAME).filter ?? null
  } catch {
    return null
  }
}

function optionsOf(editor: AnyEditor): BlockHandleOptions {
  try {
    return { ...DEFAULTS, ...editor.getPluginOptions<Partial<BlockHandleOptions>>(NAME) }
  } catch {
    return DEFAULTS
  }
}

/** The content state of `parent` before child `index` (null when the content does not match up to there). */
function stateBefore(registry: Registry, doc: ReadDoc, parent: Path, index: number): ContentMatch | null {
  let state: ContentMatch | null = registry.contentMatch(typeAt(doc, parent)) ?? null
  const kids = childrenAt(doc, parent)
  for (let i = 0; i < index && state; i++) state = matchChild(state, kids[i]!, registry)
  return state
}

/** Whether the only type `state` admits is `type`. */
const onlyAdmits = (state: ContentMatch | null, type: string) =>
  !!state && state.edges.length > 0 && state.edges.every((e) => e.type === type)

/**
 * The kind of child `index` of `parent` given the content state before it: a title (a textblock at
 * index 0 of a block whose content admits only its type there: a list item's first paragraph, a
 * toggle's summary), a fixed slot (the only type admitted there, not repeatable: a toggle's body),
 * or a plain child.
 */
function slotKind(registry: Registry, parent: Path, index: number, node: ReadEl, state: ContentMatch | null): 'title' | 'fixed' | 'plain' {
  if (!registry.node(node.type) || !onlyAdmits(state, node.type)) return 'plain'
  if (index === 0 && parent.length > 0 && registry.isTextblock(node.type)) return 'title'
  const after = state!.matchType(node.type)
  return after && after.matchType(node.type) ? 'plain' : 'fixed'
}

/** The default handle rule for one element, given its slot. */
function defaultRule(registry: Registry, node: ReadEl, kind: 'title' | 'fixed' | 'plain'): boolean {
  if (kind !== 'plain' || registry.isIsolating(node.type)) return false
  return !isRow(registry, node)
}

/** A row: an element whose children are all isolating cells. */
function isRow(registry: Registry, node: ReadEl): boolean {
  const kids = node.children ?? []
  return kids.length > 0 && kids.every((k) => isElement(k) && registry.isIsolating(k.type))
}

/**
 * Whether a move may take `node` out of its parent, or remove it once emptied: a block that is not
 * isolating (a cell) nor a row. Unknown types may move but are never removed (see `planMove`).
 */
function movable(registry: Registry, node: ReadNode): boolean {
  return isElement(node) && isBlock(node, registry) && !registry.isIsolating(node.type) && !isRow(registry, node as ReadEl)
}

/** The handle rules of one editor, with its filter read once. */
interface Rules {
  editor: AnyEditor
  registry: Registry
  filter: BlockFilter | null
  /** `isHandleWith` results by doc and path. */
  memo: WeakMap<object, Map<string, boolean>>
}
const rulesOf = (editor: AnyEditor): Rules => ({ editor, registry: editor.registry, filter: filterOf(editor), memo: new WeakMap() })

/** Whether the parent at `parent` lets its children have handles (the doc, or a non-opaque element). */
function childrenHandled(rules: Rules, doc: ReadDoc, parent: Path): boolean {
  if (parent.length === 0) return true
  const el = elementAt(doc, parent)
  return !!el && !isOpaque(el, rules.registry)
}

/** For every child of `parent`: whether it is a handle block, and whether it is its parent's title. */
function childFlags(rules: Rules, doc: ReadDoc, parent: Path): { handle: boolean; title: boolean }[] {
  const kids = childrenAt(doc, parent)
  const handled = childrenHandled(rules, doc, parent)
  let state: ContentMatch | null = registryMatch(rules.registry, doc, parent)
  return kids.map((kid, i) => {
    const before = state
    if (state) state = matchChild(state, kid, rules.registry)
    if (!handled || !isElement(kid) || !isBlock(kid, rules.registry)) return { handle: false, title: false }
    const el = kid as ReadEl
    const kind = slotKind(rules.registry, parent, i, el, before)
    const path = [...parent, i]
    const handle = rules.filter ? rules.filter(el, path, rules.editor) : defaultRule(rules.registry, el, kind)
    return { handle, title: kind === 'title' }
  })
}

const registryMatch = (registry: Registry, doc: ReadDoc, parent: Path) => registry.contentMatch(typeAt(doc, parent)) ?? null

function isHandleWith(rules: Rules, doc: ReadDoc, path: Path): boolean {
  let byPath = rules.memo.get(doc)
  if (!byPath) rules.memo.set(doc, (byPath = new Map()))
  const key = path.join(",")
  let out = byPath.get(key)
  if (out === undefined) byPath.set(key, (out = computeHandle(rules, doc, path)))
  return out
}

function computeHandle(rules: Rules, doc: ReadDoc, path: Path): boolean {
  const el = elementAt(doc, path)
  if (!el || !isBlock(el, rules.registry)) return false
  const parent = parentOf(path)
  if (!childrenHandled(rules, doc, parent)) return false
  if (rules.filter) return rules.filter(el, path, rules.editor)
  const index = lastOf(path)
  return defaultRule(rules.registry, el, slotKind(rules.registry, parent, index, el, stateBefore(rules.registry, doc, parent, index)))
}

/**
 * Whether the element at `path` of `doc` gets a handle. With the `filter` option, that filter
 * decides (for element blocks). The default rule: every element block (unknown types included)
 * except isolating nodes (table cells), rows (elements whose children are all isolating), a child
 * in a fixed slot of its parent (the only type its content admits there, not repeatable: a toggle's
 * summary and body), and a parent's title (a textblock at index 0 of a block whose content admits
 * only its type there: a list item's first paragraph). Children of opaque elements get none.
 */
export function isHandleBlock(editor: AnyEditor, doc: ReadDoc, path: Path): boolean {
  return isHandleWith(rulesOf(editor), doc, path)
}

function handleAtWith(rules: Rules, doc: ReadDoc, path: Path): BlockRef | null {
  for (let depth = path.length; depth >= 1; depth--) {
    const p = path.slice(0, depth)
    if (isHandleWith(rules, doc, p)) return { id: (elementAt(doc, p) as ReadEl).id, path: p }
  }
  return null
}

/**
 * The nearest handle block at or around `path` (the node at `path` included): a list item's title
 * gives the list item, a toggle's summary the toggle. Null when there is none (or no such path).
 */
export function handleBlockAt(editor: AnyEditor, doc: ReadDoc, path: Path): BlockRef | null {
  if (!nodeAt(doc, path)) return null
  return handleAtWith(rulesOf(editor), doc, path)
}

// --- validity ---

/** Whether every node of `nodes` is of a type in `set` (unknown types fit anywhere, as in `fits`). */
const allIn = (registry: Registry, set: ReadonlySet<string>, nodes: readonly ReadNode[]) =>
  nodes.every((n) => isElement(n) && (!registry.node(n.type) || set.has(n.type)))

/**
 * Whether `type` holds valid content of `length` children once `changed` (the nodes moved in or out)
 * are moved. For repeated content (`block+`) with `changed` all of its types, only emptiness is
 * checked from the counts, without building the children (O(`changed`)): the rest of the content is
 * taken as it is, as `acceptsAt` does. Otherwise `build()` gives the children and `fits` decides.
 */
function fitsCount(
  registry: Registry,
  type: string,
  length: number,
  changed: readonly ReadNode[],
  build: () => readonly ReadNode[],
  inserting = false,
): boolean {
  const match = registry.contentMatch(type)
  if (!match) return false
  const repeated = repeatedTypes(match)
  if (repeated) {
    if (allIn(registry, repeated, changed)) return length > 0 || match.validEnd
    // A known type the repeated content never admits cannot be inserted anywhere in it.
    if (inserting) return false
  }
  return fits(registry, type, build())
}

interface MovePlan {
  /** The source container the move empties, removed after the move; null when there is none. */
  emptied: Path | null
}

/** Whether moving `from` (contiguous siblings) to `to` gives valid content, and how; null when it does not. */
function planMove(rules: Rules, doc: ReadDoc, from: readonly Path[], to: DropTarget): MovePlan | null {
  const { registry } = rules
  if (from.length === 0 || from[0]!.length === 0) return null
  const source = parentOf(from[0]!)
  const first = lastOf(from[0]!)
  for (let k = 0; k < from.length; k++) {
    const f = from[k]!
    if (f.length !== from[0]!.length || !samePath(parentOf(f), source) || lastOf(f) !== first + k) return null
  }
  if (source.length > 0) {
    // Children of an opaque or unknown element are not the editor's to move.
    const el = elementAt(doc, source)
    if (!el || isOpaque(el, registry)) return null
  }
  const sKids = childrenAt(doc, source)
  const count = from.length
  if (first < 0 || first + count > sKids.length) return null
  const moved = sKids.slice(first, first + count)
  if (!moved.every((n) => movable(registry, n))) return null

  const target = to.parent
  if (target.length > 0) {
    const el = elementAt(doc, target)
    if (!el || isOpaque(el, registry)) return null
  }
  if (from.some((f) => withinOrSame(f, target))) return null
  const tType = typeAt(doc, target)
  if (!registry.contentMatch(tType) || (target.length > 0 && registry.isTextblock(tType))) return null
  const tKids = childrenAt(doc, target)
  if (!Number.isInteger(to.index) || to.index < 0 || to.index > tKids.length) return null

  const without = (kids: readonly ReadNode[]) => [...kids.slice(0, first), ...kids.slice(first + count)]
  const insert = (kids: readonly ReadNode[], at: number) => [...kids.slice(0, at), ...moved, ...kids.slice(at)]
  if (samePath(source, target)) {
    // A no-op: the blocks would land where they are.
    if (to.index >= first && to.index <= first + count) return null
    const at = to.index > first ? to.index - count : to.index
    return fitsCount(registry, tType, sKids.length, moved, () => insert(without(sKids), at), true) ? { emptied: null } : null
  }
  if (!fitsCount(registry, tType, tKids.length + count, moved, () => insert(tKids, to.index), true)) return null
  const sType = typeAt(doc, source)
  const rest = sKids.length - count
  if (rest > 0 ? fitsCount(registry, sType, rest, moved, () => without(sKids)) : registry.contentMatch(sType)?.validEnd)
    return { emptied: null }
  // The source container is left empty: it goes with the move when it is a known, movable handle
  // block itself and its own parent stays valid (the only item dragged out of a nested list, the only
  // block out of a quote). A cell, a row, a toggle body or an unknown element is never removed.
  if (rest > 0 || source.length === 0) return null
  const sNode = elementAt(doc, source)!
  if (!registry.node(sNode.type) || !movable(registry, sNode) || !isHandleWith(rules, doc, source)) return null
  const grand = parentOf(source)
  const sameGrand = samePath(grand, target)
  const gKids = childrenAt(doc, grand)
  const gLength = gKids.length - 1 + (sameGrand ? count : 0)
  const changed = sameGrand ? [sNode, ...moved] : [sNode]
  const build = () => (sameGrand ? insert(tKids, to.index) : gKids).filter((k) => k !== sNode)
  return fitsCount(registry, typeAt(doc, grand), gLength, changed, build, sameGrand) ? { emptied: source } : null
}

/**
 * Whether `moveBlock(from, to)` would apply on `doc`: `from` are contiguous siblings (in order), `to`
 * is in the doc or a non-opaque container and not inside a moved block, the move is not a no-op, and
 * the result is valid: the target's content fits with the moved blocks, and the source's without
 * them (or, when the move empties it, the source is a handle block whose own parent stays valid
 * without it: it is removed with the move). Content repeating one set of types (`block+`) is only
 * checked for emptiness, as `acceptsAt` does.
 */
export function canMoveBlocks(editor: AnyEditor, doc: ReadDoc, from: readonly Path[], to: DropTarget): boolean {
  return planMove(rulesOf(editor), doc, from, to) !== null
}

/**
 * Every valid drop target for `dragged` (contiguous siblings) in the editor's doc, in document
 * order: the slots of the doc and of non-opaque containers that sit next to a handle block (or right
 * after a title: into a list item, after its first paragraph) and pass `canMoveBlocks`. No-op slots
 * are left out. Pure: reads the editor's state and options only.
 */
export function dropTargets(editor: AnyEditor, dragged: readonly Path[]): DropTarget[] {
  const rules = rulesOf(editor)
  const doc = editor.state.doc
  const out: DropTarget[] = []
  const visit = (parent: Path) => {
    if (dragged.some((d) => withinOrSame(d, parent))) return
    const kids = childrenAt(doc, parent)
    const flags = childFlags(rules, doc, parent)
    for (let i = 0; i <= kids.length; i++) {
      const next = i < kids.length && flags[i]!.handle
      const prev = i > 0 && (flags[i - 1]!.handle || flags[i - 1]!.title)
      if ((next || prev) && planMove(rules, doc, dragged, { parent, index: i })) out.push({ parent, index: i })
    }
    kids.forEach((kid, i) => {
      if (isContainer(kid, rules.registry)) visit([...parent, i])
    })
  }
  visit([])
  return out.sort((a, b) => comparePath([...a.parent, a.index], [...b.parent, b.index]))
}

// --- moving ---

/** The `newPath` (pre-move coordinates, Slate semantics) that puts the node at `from` before position `dest`. */
function newPathFor(from: Path, dest: Path): Path {
  if (from.length === dest.length && samePath(parentOf(from), parentOf(dest)) && lastOf(from) < lastOf(dest))
    return [...parentOf(dest), lastOf(dest) - 1]
  return dest
}

const mapPath = (path: Path | null, op: Parameters<typeof transformPath>[1]): Path | null =>
  path === null ? null : transformPath(path, op)

/** Moves `from` to `to` on `tr` per `plan`; the selection follows (see `moveBlock`). */
function applyMove(tr: Transaction, from: readonly Path[], to: DropTarget, plan: MovePlan): void {
  const doc = tr.doc
  // Decided on the main range: when it is inside the moved blocks, every range is kept as the ops map it.
  const sel = tr.selection
  const main = sel && mainRange(sel)
  const inside =
    !!main &&
    (main.node ? [main.node] : [main.anchor.path, main.focus.path]).every((p) => from.some((f) => withinOrSame(f, p)))
  const tKids = childrenAt(doc, to.parent)
  let anchor: Path | null = to.index < tKids.length ? [...to.parent, to.index] : null
  let target: Path | null = to.parent
  let emptied: Path | null = plan.emptied
  const cur: (Path | null)[] = from.map((f) => [...f])
  for (let k = 0; k < cur.length; k++) {
    const src = cur[k]!
    const dest = anchor ?? [...target!, childrenAt(tr.doc, target!).length]
    const op = { type: 'move_node' as const, path: src, newPath: newPathFor(src, dest) }
    tr.apply(op)
    for (let j = 0; j < cur.length; j++) cur[j] = mapPath(cur[j]!, op)
    anchor = mapPath(anchor, op)
    target = mapPath(target, op)
    emptied = mapPath(emptied, op)
  }
  let firstPath: Path | null = cur[0]!
  if (emptied) {
    const at = tr.ops.length
    tr.removeNode(emptied)
    for (const op of tr.ops.slice(at)) firstPath = mapPath(firstPath, op)
  }
  if (!inside && firstPath) caretAtStart(tr, firstPath)
}

/** A caret at the start of the block at `path` (a node selection for an opaque one). */
function caretAtStart(tr: Transaction, path: Path): void {
  const el = elementAt(tr.doc, path)
  if (!el) return
  if (isOpaque(el, tr.registry)) {
    try {
      tr.setSelection(nodeSelection(tr.doc, tr.registry, path))
    } catch {
      // No editable text to anchor the caret: the mapped selection stays.
    }
    return
  }
  for (const [, rel] of editableTextEntries(el, tr.registry)) {
    const point = { path: [...path, ...rel], offset: 0 }
    tr.setSelection(single({ anchor: point, focus: point }))
    return
  }
}

const toPaths = (from: Path | readonly Path[]): Path[] =>
  from.length > 0 && typeof from[0] === 'number' ? [from as Path] : (from as readonly Path[]).map((p) => [...p])

/** The sibling run of handle blocks the main range covers (its node, or the blocks of its two ends lifted to one parent). */
function selectedRun(rules: Rules, doc: ReadDoc, state: { selection: EditorState['selection'] }): Path[] | null {
  const sel = state.selection
  if (!sel) return null
  const range = mainRange(sel)
  if (range.node) {
    const b = handleAtWith(rules, doc, range.node)
    return b ? [b.path] : null
  }
  const { start, end } = toRange(range)
  let a = handleAtWith(rules, doc, start.path)?.path ?? null
  let b = handleAtWith(rules, doc, end.path)?.path ?? null
  while (a && b && !samePath(parentOf(a), parentOf(b))) {
    const liftA = a.length >= b.length
    const liftB = b.length >= a.length
    if (liftA) a = a.length > 1 ? (handleAtWith(rules, doc, parentOf(a))?.path ?? null) : null
    if (liftB) b = b.length > 1 ? (handleAtWith(rules, doc, parentOf(b))?.path ?? null) : null
  }
  if (!a || !b) return null
  const parent = parentOf(a)
  const out: Path[] = []
  for (let i = Math.min(lastOf(a), lastOf(b)); i <= Math.max(lastOf(a), lastOf(b)); i++) out.push([...parent, i])
  return out
}

/** The block(s) a drag on `block` moves: the main range's sibling run when it holds `block` and spans several blocks, else `block`. */
export function blocksToMove(editor: AnyEditor, block: BlockRef): Path[] {
  const rules = rulesOf(editor)
  const run = selectedRun(rules, editor.state.doc, editor.state)
  if (run && run.length > 1 && run.some((p) => samePath(p, block.path))) return run
  return [[...block.path]]
}

/** Keyboard move: the first valid slot up (`dir` -1) or down (+1) from the run, at its level, then out of its ancestors. */
function keyboardTarget(rules: Rules, doc: ReadDoc, run: Path[], dir: -1 | 1): DropTarget | null {
  const parent = parentOf(run[0]!)
  const first = lastOf(run[0]!)
  const last = lastOf(run[run.length - 1]!)
  const len = childrenAt(doc, parent).length
  const ok = (t: DropTarget) => planMove(rules, doc, run, t) !== null
  if (dir < 0) {
    for (let j = first - 1; j >= 0; j--) if (ok({ parent, index: j })) return { parent, index: j }
  } else {
    for (let j = last + 2; j <= len; j++) if (ok({ parent, index: j })) return { parent, index: j }
  }
  for (let p = parent; p.length > 0; p = parentOf(p)) {
    // Never out of an isolating ancestor (a table cell).
    const el = elementAt(doc, p)
    if (!el || rules.registry.isIsolating(el.type)) return null
    const t = { parent: parentOf(p), index: lastOf(p) + (dir > 0 ? 1 : 0) }
    if (ok(t)) return t
  }
  return null
}

const moveCommand =
  (dir: -1 | 1, editor: () => AnyEditor, at?: Path): Command =>
  ({ tr }) => {
    const rules = rulesOf(editor())
    const run = at ? (elementAt(tr.doc, at) ? [[...at]] : null) : selectedRun(rules, tr.doc, tr)
    if (!run) return false
    const target = keyboardTarget(rules, tr.doc, run, dir)
    const plan = target && planMove(rules, tr.doc, run, target)
    if (!target || !plan) return false
    applyMove(tr, run, target, plan)
    return true
  }

// --- geometry ---

function rectOf(el: Element | null): DOMRect | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return r.height > 0 || r.width > 0 ? r : null
}

const domAt = (view: EditorView, path: Path): HTMLElement | null => view.renderer.elementAt(path)

type RectAt = (path: Path) => DOMRect | null

function lineWith(doc: ReadDoc, target: DropTarget, rect: RectAt): IndicatorLine | null {
  if (target.parent.length > 0 && !elementAt(doc, target.parent)) return null
  const kids = childrenAt(doc, target.parent)
  const { parent, index } = target
  if (index < kids.length) {
    const r = rect([...parent, index])
    if (!r) return null
    const prev = index > 0 ? rect([...parent, index - 1]) : null
    return { left: r.left, top: prev ? (prev.bottom + r.top) / 2 : r.top, width: r.width }
  }
  if (index === 0) return null
  const prev = rect([...parent, index - 1])
  return prev ? { left: prev.left, top: prev.bottom, width: prev.width } : null
}

/** The indicator line of `target` (viewport coordinates): the middle of the gap before child `index`, or the bottom of the last child. Null when not laid out. */
export function targetLine(view: EditorView, target: DropTarget): IndicatorLine | null {
  return lineWith(view.editor.state.doc, target, (p) => rectOf(domAt(view, p)))
}

/** The root's content origin in the viewport: its rect minus its own scroll, so positions measured against it survive scrolling. */
function rootOrigin(view: EditorView): { left: number; top: number } {
  const r = view.root.getBoundingClientRect()
  return { left: r.left - view.root.scrollLeft, top: r.top - view.root.scrollTop }
}

/**
 * The measured lines of some targets (`measureTargets`), relative to the root's content and sorted by
 * their top, so `targetAt` finds the nearest by binary search. Page scrolling and scrolling the root
 * keep it valid; measure again after a resize or a doc change.
 */
export interface TargetIndex {
  readonly lines: readonly { target: DropTarget; left: number; top: number; width: number }[]
}

/** Measures `targets` once (each child rect read once) for `targetAt`. Targets not laid out are left out. */
export function measureTargets(view: EditorView, targets: readonly DropTarget[]): TargetIndex {
  const doc = view.editor.state.doc
  const origin = rootOrigin(view)
  const cache = new Map<string, DOMRect | null>()
  const rect: RectAt = (path) => {
    const key = path.join(',')
    let r = cache.get(key)
    if (r === undefined) cache.set(key, (r = rectOf(domAt(view, path))))
    return r
  }
  const lines: { target: DropTarget; left: number; top: number; width: number }[] = []
  for (const target of targets) {
    const line = lineWith(doc, target, rect)
    if (line) lines.push({ target, left: line.left - origin.left, top: line.top - origin.top, width: line.width })
  }
  // A stable sort: lines at one height stay in document order.
  lines.sort((a, b) => a.top - b.top)
  return { lines }
}

/** Lines within this distance (px) of the nearest one are one boundary, told apart by depth. */
const SAME_LINE = 10

/**
 * The valid target nearest to the pointer at (`x`, `y`) for `dragged`: the nearest line by y; among
 * the lines within 10 px of it (one boundary at several depths: after a nested item, after its list,
 * after the outer item…), the one whose left edge is closest to `x + grabOffsetX` (the grabbed
 * block's left edge as the pointer moved it), so moving right nests and moving left un-nests. Null
 * when no target is laid out, or the pointer is more than `margin` (default: the `hoverMargin`
 * option) outside the root. `index` (from `measureTargets`) makes it O(log n); without it the
 * targets (`targets`, default `dropTargets(view.editor, dragged)`) are measured for this call.
 */
export function targetAt(
  view: EditorView,
  x: number,
  y: number,
  dragged: readonly Path[],
  opts: { targets?: readonly DropTarget[]; index?: TargetIndex; grabOffsetX?: number; margin?: number } = {},
): { target: DropTarget; line: IndicatorLine } | null {
  const editor = view.editor as AnyEditor
  const margin = opts.margin ?? optionsOf(editor).hoverMargin
  const root = view.root.getBoundingClientRect()
  if (x < root.left - margin || x > root.right + margin || y < root.top - margin || y > root.bottom + margin) return null
  const { lines } = opts.index ?? measureTargets(view, opts.targets ?? dropTargets(editor, dragged))
  if (lines.length === 0) return null
  const origin = rootOrigin(view)
  const ry = y - origin.top
  // The first line at or below the pointer; the nearest is it or the one before (the earlier on a tie).
  let lo = 0
  let hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid]!.top < ry) lo = mid + 1
    else hi = mid
  }
  let best = lo
  if (lo === lines.length || (lo > 0 && Math.abs(lines[lo - 1]!.top - ry) <= Math.abs(lines[lo]!.top - ry))) best = lo - 1
  const top = lines[best]!.top
  let from = best
  while (from > 0 && Math.abs(lines[from - 1]!.top - top) <= SAME_LINE) from--
  let to = best
  while (to < lines.length - 1 && Math.abs(lines[to + 1]!.top - top) <= SAME_LINE) to++
  const effX = x + (opts.grabOffsetX ?? 0) - origin.left
  // The nearest line wins ties: another depth only when its left edge is strictly closer.
  let pick = best
  for (let i = from; i <= to; i++) {
    if (Math.abs(lines[i]!.left - effX) < Math.abs(lines[pick]!.left - effX)) pick = i
  }
  const l = lines[pick]!
  return { target: l.target, line: { left: l.left + origin.left, top: l.top + origin.top, width: l.width } }
}

/** Above this many children, `blockAtCoords` binary-searches a level instead of scanning it. */
const SCAN_LIMIT = 16

/**
 * The child of `path` under (`x`, `y`): the one whose rect holds the point, else the first whose rect
 * holds `y` (`byX` false: the left margin, the gutter beside a block). Children are searched by y
 * (binary search on long levels: they are stacked), then by x among those sharing the line (cells).
 */
function childAtCoords(
  view: EditorView,
  kids: readonly ReadNode[],
  path: Path,
  x: number,
  y: number,
): { index: number; byX: boolean } | null {
  const rect = (i: number) => (isElement(kids[i]!) ? rectOf(domAt(view, [...path, i])) : null)
  const holdsY = (r: DOMRect | null) => !!r && y >= r.top && y < r.bottom
  let start = 0
  let end = kids.length
  if (kids.length > SCAN_LIMIT) {
    let lo = 0
    let hi = kids.length - 1
    let found = -1
    let blind = false
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const r = rect(mid)
      if (!r) {
        // A child not laid out (hidden): scan the level instead.
        blind = true
        break
      }
      if (y < r.top) hi = mid - 1
      else if (y >= r.bottom) lo = mid + 1
      else {
        found = mid
        break
      }
    }
    if (!blind) {
      if (found < 0) return null
      start = found
      end = found + 1
      while (start > 0 && holdsY(rect(start - 1))) start--
      while (end < kids.length && holdsY(rect(end))) end++
    }
  }
  let vertical = -1
  for (let i = start; i < end; i++) {
    const r = rect(i)
    if (!r || !holdsY(r)) continue
    if (x >= r.left && x <= r.right) return { index: i, byX: true }
    if (vertical < 0) vertical = i
  }
  return vertical < 0 ? null : { index: vertical, byX: false }
}

/**
 * The handle block at (`x`, `y`): descends from the doc into the child whose rect holds the point,
 * keeping the deepest handle block on the way. When no child holds it horizontally (the left margin,
 * the gutter beside a table or a list), the child holding `y` is taken and the descent stops there:
 * the gutter beside a table gives the table, beside a list the list, while a pointer over a nested
 * item gives that item. Null outside the root (it extends `hoverMargin` px to the left) or between blocks.
 */
export function blockAtCoords(view: EditorView, x: number, y: number): BlockRef | null {
  const editor = view.editor as AnyEditor
  const rules = rulesOf(editor)
  const doc = editor.state.doc
  const root = view.root.getBoundingClientRect()
  const margin = optionsOf(editor).hoverMargin
  if (y < root.top || y >= root.bottom || x < root.left - margin || x > root.right) return null
  let path: Path = []
  let found: BlockRef | null = null
  for (;;) {
    if (path.length > 0) {
      const el = elementAt(doc, path)!
      if (isOpaque(el, rules.registry) || rules.registry.isTextblock(el.type)) break
    }
    const hit = childAtCoords(view, childrenAt(doc, path), path, x, y)
    if (!hit) break
    path = [...path, hit.index]
    if (isHandleWith(rules, doc, path)) found = { id: (elementAt(doc, path) as ReadEl).id, path }
    if (!hit.byX) break
  }
  return found
}

// --- state ---

const sameRef = (a: BlockRef | null, b: BlockRef | null) => a === b || (!!a && !!b && a.id === b.id && samePath(a.path, b.path))
const sameTarget = (a: DropTarget | null, b: DropTarget | null) =>
  a === b || (!!a && !!b && a.index === b.index && samePath(a.parent, b.parent))
const sameDrag = (a: DragState | null, b: DragState | null) =>
  a === b ||
  (!!a &&
    !!b &&
    sameTarget(a.target, b.target) &&
    a.blocks.length === b.blocks.length &&
    a.blocks.every((x, i) => sameRef(x, b.blocks[i]!)))

/** `ref` mapped through `tr`'s ops (looked up by id when the path no longer holds it); null when it is gone. */
function mapRef(ref: BlockRef, tr: Transaction): BlockRef | null {
  let path: Path | null = ref.path
  for (const op of tr.ops) {
    path = transformPath(path, op)
    if (!path) break
  }
  if (path && elementAt(tr.doc, path)?.id === ref.id) return { id: ref.id, path }
  const found = findPathById(tr.doc, ref.id)
  return found ? { id: ref.id, path: found } : null
}

function caretBlock(editor: AnyEditor, state: { doc: ReadDoc; selection: EditorState['selection'] }): BlockRef | null {
  if (!state.selection) return null
  const range = mainRange(state.selection)
  return handleBlockAt(editor, state.doc, range.node ?? range.focus.path)
}

const DEFAULTS: BlockHandleOptions = {
  filter: null,
  dragThreshold: 4,
  autoScroll: true,
  keyboard: true,
  hoverMargin: 48,
  focusKey: 'Alt-F10',
}

/** The nearest scrollable element at or above `el` (the root itself may scroll); the document's scrolling element when none. */
export function scrollParent(el: HTMLElement): HTMLElement {
  const doc = el.ownerDocument
  for (let cur: HTMLElement | null = el; cur && cur !== doc.body && cur !== doc.documentElement; cur = cur.parentElement) {
    const style = doc.defaultView?.getComputedStyle(cur)
    if (style && /(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight) return cur
  }
  return (doc.scrollingElement as HTMLElement | null) ?? doc.documentElement
}

/** Keys that never hide the handle on their own. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS', 'Hyper', 'Super'])

/** What the storage keeps besides its public methods (the plugin's hooks use it). */
interface Internal {
  set(partial: Partial<BlockHandleState>): void
  /** Notifies the subscribers with a new state object even when nothing changed (a view was mounted). */
  touch(): void
  /** Set by the plugin's own keymap during a keydown, so that keydown does not hide the handle. */
  ownKey: boolean
  /** Calls the `onKeyboardMove` listeners. */
  announce(dir: 'up' | 'down', blocks: BlockRef[]): void
}
const internals = new WeakMap<BlockHandleStorage, Internal>()
const internalOf = (storage: BlockHandleStorage | undefined) => (storage ? internals.get(storage) : undefined)

export const blockHandle = definePlugin({
  name: NAME,
  options: DEFAULTS,
  commands: (ctx) => ({
    /**
     * Moves the blocks at `from` (one path, or contiguous siblings in order) before child
     * `to.index` of `to.parent`, as `move_node` ops on the tr (one undo step; the blocks keep their
     * ids). A source container the move empties is removed in the same tr (see `canMoveBlocks`).
     * False, with no ops, when `canMoveBlocks` says no. The selection follows the blocks when its main
     * range was inside them (every range is mapped); otherwise it becomes a caret at the start of the
     * first moved block (a node selection for an opaque one).
     */
    moveBlock:
      (from: Path | readonly Path[], to: DropTarget): Command =>
      ({ tr }) => {
        const paths = toPaths(from)
        const plan = planMove(rulesOf(ctx.editor as AnyEditor), tr.doc, paths, to)
        if (!plan) return false
        applyMove(tr, paths, to, plan)
        return true
      },
    /**
     * Moves the block(s) of the main range (acts on the main range on purpose: one run of sibling
     * blocks) up: before the previous sibling when valid, else the nearest earlier valid slot at
     * their level, else out of their parent (before it, then before each ancestor in turn). Never
     * steps into a container, never out of an isolating one (a table cell). False, with no ops, when
     * there is nowhere to go. With `at`, moves the block at that path instead of the selection's.
     */
    moveBlockUp: (at?: Path): Command => moveCommand(-1, () => ctx.editor as AnyEditor, at),
    /** `moveBlockUp` downwards: after the next sibling, else later at their level, else after their parent, then each ancestor. */
    moveBlockDown: (at?: Path): Command => moveCommand(1, () => ctx.editor as AnyEditor, at),
    /**
     * Selects the block at `path`: a node selection for an opaque block, else a text range from the
     * start of its first editable text to the end of its last. False when it has none.
     */
    selectBlock:
      (path: Path): Command =>
      ({ tr }) => {
        const el = elementAt(tr.doc, path)
        if (!el) return false
        if (isOpaque(el, tr.registry)) {
          try {
            tr.setSelection(nodeSelection(tr.doc, tr.registry, path))
            return true
          } catch {
            return false
          }
        }
        const texts = [...editableTextEntries(el, tr.registry)]
        if (texts.length === 0) return false
        const [, firstRel] = texts[0]!
        const [lastText, lastRel] = texts[texts.length - 1]!
        tr.setSelection(
          single({
            anchor: { path: [...path, ...firstRel], offset: 0 },
            focus: { path: [...path, ...lastRel], offset: lastText.text.length },
          }),
        )
        return true
      },
  }),
  storage: (ctx): BlockHandleStorage => {
    const editor = () => ctx.editor as AnyEditor
    const activateListeners = new Set<ActivateListener>()
    const moveListeners = new Set<(p: { x: number; y: number }) => void>()
    const focusListeners = new Set<() => boolean | void>()
    const keyboardListeners = new Set<(e: KeyboardMoveEvent) => void>()
    const subscribers = new Set<() => void>()
    let state: BlockHandleState = { hover: null, dragging: null, via: null, popup: false }
    let session: { cancel(): void } | null = null
    const notify = () => {
      for (const listener of [...subscribers]) listener()
    }
    const set = (partial: Partial<BlockHandleState>) => {
      const next = { ...state, ...partial }
      if (
        sameRef(next.hover, state.hover) &&
        sameDrag(next.dragging, state.dragging) &&
        next.via === state.via &&
        next.popup === state.popup
      )
        return
      state = next
      notify()
    }
    const subscribe = <T>(listeners: Set<T>, listener: T) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
    const current = (block: BlockRef): BlockRef | null => {
      const doc = editor().state.doc
      if (elementAt(doc, block.path)?.id === block.id) return block
      const path = findPathById(doc, block.id)
      return path ? { id: block.id, path } : null
    }
    const activate: BlockHandleStorage['activate'] = (block, info = {}) => {
      const ref = current(block)
      if (!ref) return
      if (activateListeners.size > 0) {
        const event: ActivateEvent = { editor: editor(), block: ref, anchor: info.anchor ?? null, source: info.source ?? 'pointer' }
        for (const listener of [...activateListeners]) {
          try {
            listener(event)
          } catch (error) {
            console.error('@penline/block-handle: an onActivate listener threw:', error)
          }
        }
        return
      }
      editor().view?.focus()
      ctx.commands.selectBlock(ref.path)
    }
    const announce = (dir: 'up' | 'down', blocks: BlockRef[]) => {
      const doc = editor().state.doc
      const event: KeyboardMoveEvent = { blocks, types: blocks.map((b) => elementAt(doc, b.path)?.type ?? ''), dir }
      for (const listener of [...keyboardListeners]) listener(event)
    }
    const storage: BlockHandleStorage = {
      getState: () => state,
      subscribe: (listener) => subscribe(subscribers, listener),
      onActivate: (listener) => {
        activateListeners.add(listener)
        set({ popup: true })
        return () => {
          activateListeners.delete(listener)
          set({ popup: activateListeners.size > 0 })
        }
      },
      activate,
      setHover: (block) => set({ hover: block, via: block ? 'pointer' : null }),
      focusHandle: (of) => {
        const ed = editor()
        const block = of ? current(of) : caretBlock(ed, ed.state)
        if (!block || focusListeners.size === 0) return false
        set({ hover: block, via: 'caret' })
        let focused = false
        for (const listener of [...focusListeners]) if (listener() === true) focused = true
        return focused
      },
      onFocusRequest: (listener) => subscribe(focusListeners, listener),
      moveHandleBlock: (block, dir) => {
        const ref = current(block)
        if (!ref) return false
        const ids = [ref.id]
        const ok = dir === 'up' ? ctx.commands.moveBlockUp(ref.path) : ctx.commands.moveBlockDown(ref.path)
        if (!ok) return false
        const doc = editor().state.doc
        announce(dir, ids.map((id) => ({ id, path: findPathById(doc, id)! })))
        return true
      },
      onKeyboardMove: (listener) => subscribe(keyboardListeners, listener),
      cancelDrag: () => session?.cancel(),
      onDragMove: (listener) => subscribe(moveListeners, listener),
      beginPointer: (block, event, info = {}) => {
        const view = editor().view
        // No drag while an IME composes: the composition owns the DOM.
        if (!view || view.composing) return
        session?.cancel()
        const options = optionsOf(editor())
        const doc = view.root.ownerDocument
        const win = doc.defaultView
        const start = { x: event.clientX, y: event.clientY }
        let last = start
        let started = false
        let dragged: Path[] = []
        let ids: string[] = []
        let index: TargetIndex = { lines: [] }
        let builtFor: ReadDoc | null = null
        let measured = false
        let grabOffsetX = 0
        let frame = 0
        const capture = event.target as Element | null
        if (capture && event.pointerId !== undefined && typeof capture.setPointerCapture === 'function') {
          try {
            capture.setPointerCapture(event.pointerId)
          } catch {
            // Not an active pointer (synthetic events): the document listeners still see it.
          }
        }
        const blocks = () => dragged.map((p, i) => ({ id: ids[i]!, path: p }))
        // The targets are computed per doc and measured once per doc and layout: a resize measures again.
        const rebuild = (): boolean => {
          const d = editor().state.doc
          if (builtFor !== d) {
            const paths = ids.map((id) => findPathById(d, id))
            if (paths.some((p) => !p)) return false
            dragged = paths as Path[]
            index = measureTargets(view, dropTargets(editor(), dragged))
            builtFor = d
            measured = true
          } else if (!measured) {
            index = measureTargets(view, dropTargets(editor(), dragged))
            measured = true
          }
          return true
        }
        const update = () => {
          if (!rebuild()) return cancel()
          const hit = targetAt(view, last.x, last.y, dragged, { index, grabOffsetX })
          set({ dragging: { blocks: blocks(), target: hit?.target ?? null } })
        }
        const scroll = () => {
          frame = 0
          if (!started || !options.autoScroll) return
          const { speed = 12, edge = 40 } = typeof options.autoScroll === 'object' ? options.autoScroll : {}
          const scroller = scrollParent(view.root)
          const isDoc = scroller === doc.scrollingElement || scroller === doc.documentElement
          const box = isDoc ? { top: 0, bottom: win?.innerHeight ?? 0 } : scroller.getBoundingClientRect()
          let delta = 0
          if (last.y < box.top + edge) delta = -speed * Math.min(1, (box.top + edge - last.y) / edge)
          else if (last.y > box.bottom - edge) delta = speed * Math.min(1, (last.y - (box.bottom - edge)) / edge)
          if (delta === 0) return
          const before = scroller.scrollTop
          if (isDoc) win?.scrollBy(0, delta)
          else scroller.scrollTop += delta
          // The lines are relative to the root's content: scrolling the root or any of its ancestors keeps them valid.
          if (scroller.scrollTop !== before) update()
          if (win?.requestAnimationFrame) frame = win.requestAnimationFrame(scroll)
        }
        const begin = (): boolean => {
          const ref = current(block)
          if (!ref) return false
          dragged = blocksToMove(editor(), ref)
          const d = editor().state.doc
          ids = dragged.map((p) => (elementAt(d, p) as ReadEl).id)
          builtFor = null
          const r = domAt(view, dragged[0]!)?.getBoundingClientRect()
          grabOffsetX = r ? r.left - start.x : 0
          set({ hover: ref, via: 'pointer', dragging: { blocks: blocks(), target: null } })
          return true
        }
        const samePointer = (e: Event) => {
          const id = (e as PointerEvent).pointerId
          return event.pointerId === undefined || id === undefined || id === event.pointerId
        }
        const onMove = (e: Event) => {
          if (!samePointer(e)) return
          const m = e as MouseEvent
          last = { x: m.clientX, y: m.clientY }
          if (!started) {
            if (Math.hypot(last.x - start.x, last.y - start.y) < options.dragThreshold) return
            started = begin()
            if (!started) return cancel()
          }
          update()
          if (!frame) scroll()
          for (const listener of [...moveListeners]) listener(last)
        }
        const onResize = () => {
          measured = false
        }
        // A scroll inside the root (a scrollable block) moves blocks against the root: measure again. The root's
        // own scroll and its ancestors' (the page, a panel) keep the root-relative lines valid.
        const onScroll = (e: Event) => {
          const target = e.target as globalThis.Node | null
          if (target && target !== view.root && target.nodeType === 1 && view.root.contains(target)) measured = false
          if (started) update()
        }
        const end = () => {
          doc.removeEventListener('pointermove', onMove, true)
          doc.removeEventListener('pointerup', onUp, true)
          doc.removeEventListener('pointercancel', onCancel, true)
          doc.removeEventListener('keydown', onKey, true)
          win?.removeEventListener('blur', onCancel)
          win?.removeEventListener('resize', onResize)
          doc.removeEventListener('scroll', onScroll, true)
          if (frame) win?.cancelAnimationFrame?.(frame)
          frame = 0
          if (capture && event.pointerId !== undefined && typeof capture.releasePointerCapture === 'function') {
            try {
              capture.releasePointerCapture(event.pointerId)
            } catch {
              // Already released.
            }
          }
          session = null
        }
        const cancel = () => {
          end()
          if (started) set({ dragging: null })
        }
        const onUp = (e: Event) => {
          // Another pointer, or another button than the one that pressed the handle.
          if (!samePointer(e) || ((e as MouseEvent).button ?? 0) !== 0) return
          const m = e as MouseEvent
          if (!started) {
            end()
            activate(block, { anchor: info.anchor?.() ?? null, source: 'pointer' })
            return
          }
          last = { x: m.clientX, y: m.clientY }
          update()
          const target = state.dragging?.target ?? null
          const from = dragged
          end()
          set({ dragging: null })
          if (!target) return
          view.focus()
          ctx.commands.moveBlock(from, target)
        }
        const onCancel = () => cancel()
        const onKey = (e: Event) => {
          if ((e as KeyboardEvent).key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          cancel()
        }
        doc.addEventListener('pointermove', onMove, true)
        doc.addEventListener('pointerup', onUp, true)
        doc.addEventListener('pointercancel', onCancel, true)
        doc.addEventListener('keydown', onKey, true)
        win?.addEventListener('blur', onCancel)
        win?.addEventListener('resize', onResize)
        doc.addEventListener('scroll', onScroll, true)
        session = { cancel }
      },
    }
    internals.set(storage, {
      set,
      touch: () => {
        state = { ...state }
        notify()
      },
      ownKey: false,
      announce,
    })
    return storage
  },
  keymap: (ctx): Record<string, () => boolean> => {
    // Marks the keydown as this plugin's for the root listener that runs after the keymap in the same
    // event, and clears the mark once that event is over (a keymap run without a keydown leaves none).
    const own = (fn: () => boolean) => () => {
      const internal = internalOf(ctx.storage)
      if (internal) {
        internal.ownKey = true
        setTimeout(() => {
          internal.ownKey = false
        }, 0)
      }
      return fn()
    }
    const move = (dir: 'up' | 'down') => () => {
      const editor = ctx.editor as AnyEditor
      const ok = dir === 'up' ? ctx.commands.moveBlockUp() : ctx.commands.moveBlockDown()
      if (!ok) return false
      const run = selectedRun(rulesOf(editor), editor.state.doc, editor.state) ?? []
      const doc = editor.state.doc
      const blocks = run.map((p) => ({ id: (elementAt(doc, p) as ReadEl).id, path: p }))
      internalOf(ctx.storage)?.announce(dir, blocks)
      return true
    }
    const keys: Record<string, () => boolean> = {}
    if (ctx.options.keyboard) {
      keys['Mod-Shift-ArrowUp'] = own(move('up'))
      keys['Mod-Shift-ArrowDown'] = own(move('down'))
    }
    if (ctx.options.focusKey) keys[ctx.options.focusKey] = own(() => ctx.storage?.focusHandle() ?? false)
    return keys
  },
  onMount: (ctx, view) => {
    const editor = ctx.editor as AnyEditor
    const doc = view.root.ownerDocument
    const internal = internalOf(ctx.storage)!
    const onPointerMove = (e: Event) => {
      const s = ctx.storage!.getState()
      if (s.dragging || view.composing) return
      // On the handle itself (which may sit over another block, e.g. a cell's neighbour): keep its block.
      const target = e.target as Element | null
      if (target && typeof target.closest === 'function' && target.closest(`[${HANDLE_ATTR}]`)) return
      const m = e as MouseEvent
      const block = blockAtCoords(view, m.clientX, m.clientY)
      if (block) return internal.set({ hover: block, via: 'pointer' })
      if (s.via !== 'pointer') return
      const focused = view.root.contains(doc.activeElement)
      internal.set(focused ? { hover: caretBlock(editor, editor.state), via: 'caret' } : { hover: null, via: null })
    }
    const hide = () => internal.set({ hover: null, via: 'hidden' })
    // Typing hides the handle, keymap commands too (Enter, Backspace, Tab…), but not this plugin's keys.
    const onKeyDown = (e: Event) => {
      const own = internal.ownKey
      internal.ownKey = false
      const key = (e as KeyboardEvent).key
      if (own || MODIFIER_KEYS.has(key) || ctx.storage!.getState().dragging) return
      hide()
    }
    doc.addEventListener('pointermove', onPointerMove)
    // Registered after the view's own keydown listener (the keymap), so `ownKey` is known here.
    view.root.addEventListener('keydown', onKeyDown)
    view.root.addEventListener('compositionstart', hide)
    internal.touch()
    return () => {
      ctx.storage?.cancelDrag()
      doc.removeEventListener('pointermove', onPointerMove)
      view.root.removeEventListener('keydown', onKeyDown)
      view.root.removeEventListener('compositionstart', hide)
      internal.touch()
    }
  },
  onUpdate: (ctx, { tr }) => {
    const internal = internalOf(ctx.storage)
    if (!internal) return
    const s = ctx.storage!.getState()
    const origin = tr.meta.origin
    const hover = s.hover && mapRef(s.hover, tr)
    let dragging = s.dragging
    if (dragging) {
      const blocks = dragging.blocks.map((b) => mapRef(b, tr))
      dragging = blocks.every((b) => b) ? { blocks: blocks as BlockRef[], target: null } : null
    }
    if (!s.dragging && (origin === 'input' || origin === 'paste')) internal.set({ hover: null, via: 'hidden', dragging })
    else internal.set({ hover, dragging })
  },
  onSelectionUpdate: (ctx, { tr }) => {
    const internal = internalOf(ctx.storage)
    if (!internal || tr.docChanged) return
    const s = ctx.storage!.getState()
    if (s.dragging || (s.via !== 'caret' && s.via !== 'hidden')) return
    internal.set({ hover: caretBlock(ctx.editor as AnyEditor, tr), via: 'caret' })
  },
  onFocus: (ctx) => {
    const internal = internalOf(ctx.storage)
    const s = ctx.storage?.getState()
    if (!internal || !s || s.via === 'pointer' || s.dragging) return
    const editor = ctx.editor as AnyEditor
    internal.set({ hover: caretBlock(editor, editor.state), via: 'caret' })
  },
  onBlur: (ctx, e) => {
    const internal = internalOf(ctx.storage)
    const s = ctx.storage?.getState()
    if (!internal || !s || (s.via !== 'caret' && s.via !== 'hidden')) return
    const to = e.relatedTarget as Element | null
    if (to && typeof to.closest === 'function' && to.closest(`[${HANDLE_ATTR}]`)) return
    internal.set({ hover: null, via: null })
  },
})

/** A readable name of a node type, for labels and announcements: `bulletList` gives `bullet list`. */
export function blockLabel(type: string): string {
  return type
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .toLowerCase()
}
