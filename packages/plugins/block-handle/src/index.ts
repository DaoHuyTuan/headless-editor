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
  selectionEquals,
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

/** The plugin state (`editor.getPluginState('blockHandle')`). */
export interface BlockHandleState {
  /** The block the handle is shown for; null when hidden. */
  hover: BlockRef | null
  dragging: DragState | null
  /**
   * Why `hover` is what it is: `'pointer'` (the block under the pointer), `'caret'` (the caret's block,
   * for keyboard users), `'hidden'` (typing or composing hid it, until the pointer or the caret moves), or null.
   */
  via: 'pointer' | 'caret' | 'hidden' | null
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
}

export interface BlockHandleStorage {
  /**
   * Registers an activation listener (a click, Enter or Space on the handle); returns its remover.
   * While any is registered, activation calls them instead of selecting the block. Plugins register
   * in their `onMount` and return the remover.
   */
  onActivate(listener: ActivateListener): () => void
  /**
   * Activates the handle of `block`: calls the listeners, or, when there is none, selects the block
   * (`selectBlock`) and focuses the view. `source` defaults to `'pointer'`, `anchor` to null.
   */
  activate(block: BlockRef, info?: { anchor?: DOMRect | null; source?: 'pointer' | 'keyboard' }): void
  /** Shows the handle for `block` (as if the pointer were on it), or hides it (null). Outside history. */
  setHover(block: BlockRef | null): void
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
  const kids = node.children ?? []
  // A row: every child is an isolating cell.
  return !(kids.length > 0 && kids.every((k) => isElement(k) && registry.isIsolating(k.type)))
}

/** The handle rules of one editor, with its filter read once. */
interface Rules {
  editor: AnyEditor
  registry: Registry
  filter: BlockFilter | null
}
const rulesOf = (editor: AnyEditor): Rules => ({ editor, registry: editor.registry, filter: filterOf(editor) })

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

const repeatCache = new WeakMap<ContentMatch, ReadonlySet<string> | null>()

/**
 * For content repeating one set of types in any order (the doc's `block+`, a quote's), that set;
 * null otherwise. Every reachable state has edges for exactly that set, every state after the first
 * node is a valid end.
 */
function repeatedTypes(match: ContentMatch): ReadonlySet<string> | null {
  if (repeatCache.has(match)) return repeatCache.get(match)!
  const set = new Set(match.edges.map((e) => e.type))
  let ok = set.size > 0
  const seen = new Set<ContentMatch>([match])
  const queue = match.edges.map((e) => e.next)
  while (ok && queue.length > 0) {
    const s = queue.pop()!
    if (seen.has(s)) continue
    seen.add(s)
    if (!s.validEnd || s.edges.length !== set.size || !s.edges.every((e) => set.has(e.type))) ok = false
    for (const e of s.edges) queue.push(e.next)
  }
  const out = ok ? set : null
  repeatCache.set(match, out)
  return out
}

/** Whether every node of `nodes` is of a type in `set` (unknown types fit anywhere, as in `fits`). */
const allIn = (registry: Registry, set: ReadonlySet<string>, nodes: readonly ReadNode[]) =>
  nodes.every((n) => isElement(n) && (!registry.node(n.type) || set.has(n.type)))

/**
 * Whether `type` holds valid content as `next`. For repeated content (`block+`) with `changed` all of
 * its types, only emptiness is checked (O(1)): the rest of the content is taken as it is, as
 * `acceptsAt` does.
 */
function fitsKids(registry: Registry, type: string, next: readonly ReadNode[], changed: readonly ReadNode[]): boolean {
  const match = registry.contentMatch(type)
  if (!match) return false
  const repeated = repeatedTypes(match)
  if (repeated && allIn(registry, repeated, changed)) return next.length > 0 || match.validEnd
  return fits(registry, type, next)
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
  if (source.length > 0 && !elementAt(doc, source)) return null
  const sKids = childrenAt(doc, source)
  const count = from.length
  if (first < 0 || first + count > sKids.length) return null
  const moved = sKids.slice(first, first + count)
  if (!moved.every((n) => isElement(n))) return null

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

  if (samePath(source, target)) {
    // A no-op: the blocks would land where they are.
    if (to.index >= first && to.index <= first + count) return null
    const rest = [...sKids.slice(0, first), ...sKids.slice(first + count)]
    const at = to.index > first ? to.index - count : to.index
    const next = [...rest.slice(0, at), ...moved, ...rest.slice(at)]
    return fitsKids(registry, tType, next, moved) ? { emptied: null } : null
  }
  const tNext = [...tKids.slice(0, to.index), ...moved, ...tKids.slice(to.index)]
  if (!fitsKids(registry, tType, tNext, moved)) return null
  const sRest = [...sKids.slice(0, first), ...sKids.slice(first + count)]
  const sType = typeAt(doc, source)
  if (sRest.length > 0 ? fitsKids(registry, sType, sRest, moved) : registry.contentMatch(sType)?.validEnd) return { emptied: null }
  // The source container is left empty: it goes with the move when it is a handle block itself and
  // its own parent stays valid (the only item dragged out of a nested list, the only block out of a
  // quote). A cell or a toggle body is never removed.
  if (sRest.length > 0 || source.length === 0 || !isHandleWith(rules, doc, source)) return null
  const grand = parentOf(source)
  const sNode = elementAt(doc, source)!
  const gKids = samePath(grand, target) ? tNext : childrenAt(doc, grand)
  const gNext = gKids.filter((k) => k !== sNode)
  return fitsKids(registry, typeAt(doc, grand), gNext, [sNode]) ? { emptied: source } : null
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
  const sel = tr.selection
  const inside =
    !!sel &&
    sel.ranges.every((r) => {
      const points = r.node ? [r.node] : [r.anchor.path, r.focus.path]
      return points.every((p) => from.some((f) => withinOrSame(f, p)))
    })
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
    const t = { parent: parentOf(p), index: lastOf(p) + (dir > 0 ? 1 : 0) }
    if (ok(t)) return t
  }
  return null
}

const moveCommand =
  (dir: -1 | 1, editor: () => AnyEditor): Command =>
  ({ tr }) => {
    const rules = rulesOf(editor())
    const run = selectedRun(rules, tr.doc, tr)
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

/** The indicator line of `target` (viewport coordinates): the middle of the gap before child `index`, or the bottom of the last child. Null when not laid out. */
export function targetLine(view: EditorView, target: DropTarget): IndicatorLine | null {
  const doc = view.editor.state.doc
  if (target.parent.length > 0 && !elementAt(doc, target.parent)) return null
  const kids = childrenAt(doc, target.parent)
  const { parent, index } = target
  if (index < kids.length) {
    const r = rectOf(domAt(view, [...parent, index]))
    if (!r) return null
    const prev = index > 0 ? rectOf(domAt(view, [...parent, index - 1])) : null
    return { left: r.left, top: prev ? (prev.bottom + r.top) / 2 : r.top, width: r.width }
  }
  if (index === 0) return null
  const prev = rectOf(domAt(view, [...parent, index - 1]))
  return prev ? { left: prev.left, top: prev.bottom, width: prev.width } : null
}

/** Lines within this distance (px) of the nearest one are one boundary, told apart by depth. */
const SAME_LINE = 10

/**
 * The valid target nearest to the pointer at (`x`, `y`) for `dragged`: the nearest line by y; among
 * the lines within 10 px of it (one boundary at several depths: after a nested item, after its list,
 * after the outer item…), the one whose left edge is closest to `x + grabOffsetX` (the grabbed
 * block's left edge as the pointer moved it), so moving right nests and moving left un-nests. Null
 * when no target is laid out, or the pointer is more than `margin` (default: the `hoverMargin`
 * option) outside the root. `targets` defaults to `dropTargets(view.editor, dragged)`.
 */
export function targetAt(
  view: EditorView,
  x: number,
  y: number,
  dragged: readonly Path[],
  opts: { targets?: readonly DropTarget[]; grabOffsetX?: number; margin?: number } = {},
): { target: DropTarget; line: IndicatorLine } | null {
  const editor = view.editor as AnyEditor
  const margin = opts.margin ?? optionsOf(editor).hoverMargin
  const root = view.root.getBoundingClientRect()
  if (x < root.left - margin || x > root.right + margin || y < root.top - margin || y > root.bottom + margin) return null
  const targets = opts.targets ?? dropTargets(editor, dragged)
  const lines: { target: DropTarget; line: IndicatorLine }[] = []
  for (const target of targets) {
    const line = targetLine(view, target)
    if (line) lines.push({ target, line })
  }
  if (lines.length === 0) return null
  let best = lines[0]!
  for (const l of lines) if (Math.abs(l.line.top - y) < Math.abs(best.line.top - y)) best = l
  const effX = x + (opts.grabOffsetX ?? 0)
  let pick = best
  for (const l of lines) {
    if (Math.abs(l.line.top - best.line.top) > SAME_LINE) continue
    if (Math.abs(l.line.left - effX) < Math.abs(pick.line.left - effX)) pick = l
  }
  return pick
}

/**
 * The innermost handle block at (`x`, `y`): descends from the doc into the child whose rect holds
 * the point (or, when none does horizontally, the first that holds `y`: the left margin, the gaps
 * beside a block), keeping the deepest handle block on the way. Null outside the root (it extends
 * `hoverMargin` px to the left) or between blocks.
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
    const kids = childrenAt(doc, path)
    let hit = -1
    let vertical = -1
    for (let i = 0; i < kids.length; i++) {
      if (!isElement(kids[i]!)) continue
      const r = rectOf(domAt(view, [...path, i]))
      if (!r || y < r.top || y >= r.bottom) continue
      if (x >= r.left && x <= r.right) {
        hit = i
        break
      }
      if (vertical < 0) vertical = i
    }
    const i = hit >= 0 ? hit : vertical
    if (i < 0) break
    path = [...path, i]
    if (isHandleWith(rules, doc, path)) found = { id: (elementAt(doc, path) as ReadEl).id, path }
  }
  return found
}

// --- state ---

const sameRef = (a: BlockRef | null, b: BlockRef | null) => a === b || (!!a && !!b && a.id === b.id && samePath(a.path, b.path))
const sameTarget = (a: DropTarget | null, b: DropTarget | null) =>
  a === b || (!!a && !!b && a.index === b.index && samePath(a.parent, b.parent))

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

function dispatchMeta(editor: AnyEditor, meta: Partial<BlockHandleState>): void {
  const tr = editor.createTransaction()
  tr.meta.origin = 'plugin'
  tr.meta.addToHistory = false
  tr.setMeta(NAME, meta)
  editor.dispatch(tr)
}

const DEFAULTS: BlockHandleOptions = { filter: null, dragThreshold: 4, autoScroll: true, keyboard: true, hoverMargin: 48 }

/** The nearest scrollable ancestor of `el` (its document's scrolling element when none). */
function scrollParent(el: HTMLElement): HTMLElement {
  const doc = el.ownerDocument
  for (let cur = el.parentElement; cur && cur !== doc.body; cur = cur.parentElement) {
    const style = doc.defaultView?.getComputedStyle(cur)
    if (style && /(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight) return cur
  }
  return (doc.scrollingElement as HTMLElement | null) ?? doc.documentElement
}

export const blockHandle = definePlugin({
  name: NAME,
  options: DEFAULTS,
  commands: (ctx) => ({
    /**
     * Moves the blocks at `from` (one path, or contiguous siblings in order) before child
     * `to.index` of `to.parent`, as `move_node` ops on the tr (one undo step; the blocks keep their
     * ids). A source container the move empties is removed in the same tr (see `canMoveBlocks`).
     * False, with no ops, when `canMoveBlocks` says no. The selection follows the blocks when it was
     * inside them; otherwise it becomes a caret at the start of the first moved block (a node
     * selection for an opaque one).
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
     * steps into a container. False, with no ops, when there is nowhere to go.
     */
    moveBlockUp: (): Command => moveCommand(-1, () => ctx.editor as AnyEditor),
    /** `moveBlockUp` downwards: after the next sibling, else later at their level, else after their parent, then each ancestor. */
    moveBlockDown: (): Command => moveCommand(1, () => ctx.editor as AnyEditor),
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
    let session: { cancel(): void } | null = null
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
        for (const listener of [...activateListeners]) listener(event)
        return
      }
      editor().view?.focus()
      ctx.commands.selectBlock(ref.path)
    }
    const getState = () => editor().getPluginState<BlockHandleState>(NAME)
    return {
      onActivate: (listener) => {
        activateListeners.add(listener)
        return () => {
          activateListeners.delete(listener)
        }
      },
      activate,
      setHover: (block) => {
        const s = getState()
        const via = block ? 'pointer' : null
        if (sameRef(s.hover, block) && s.via === via) return
        dispatchMeta(editor(), { hover: block, via })
      },
      cancelDrag: () => session?.cancel(),
      onDragMove: (listener) => {
        moveListeners.add(listener)
        return () => {
          moveListeners.delete(listener)
        }
      },
      beginPointer: (block, event, info = {}) => {
        const view = editor().view
        if (!view) return
        session?.cancel()
        const options = optionsOf(editor())
        const doc = view.root.ownerDocument
        const win = doc.defaultView
        const start = { x: event.clientX, y: event.clientY }
        let last = start
        let started = false
        let dragged: Path[] = []
        let ids: string[] = []
        let targets: DropTarget[] = []
        let builtFor: ReadDoc | null = null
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
        const rebuild = (): boolean => {
          const d = editor().state.doc
          if (builtFor === d) return true
          const paths = ids.map((id) => findPathById(d, id))
          if (paths.some((p) => !p)) return false
          dragged = paths as Path[]
          targets = dropTargets(editor(), dragged)
          builtFor = d
          return true
        }
        const update = () => {
          if (!rebuild()) return cancel()
          const hit = targetAt(view, last.x, last.y, dragged, { targets, grabOffsetX })
          const s = getState()
          const target = hit?.target ?? null
          if (s.dragging && sameTarget(s.dragging.target, target)) return
          dispatchMeta(editor(), { dragging: { blocks: dragged.map((p, i) => ({ id: ids[i]!, path: p })), target } })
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
          if (scroller.scrollTop !== before) update()
          if (win?.requestAnimationFrame) frame = win.requestAnimationFrame(scroll)
        }
        const begin = (): boolean => {
          const ref = current(block)
          if (!ref) return false
          dragged = blocksToMove(editor(), ref)
          const d = editor().state.doc
          ids = dragged.map((p) => (elementAt(d, p) as ReadEl).id)
          targets = dropTargets(editor(), dragged)
          builtFor = d
          const r = domAt(view, dragged[0]!)?.getBoundingClientRect()
          grabOffsetX = r ? r.left - start.x : 0
          dispatchMeta(editor(), {
            hover: ref,
            via: 'pointer',
            dragging: { blocks: dragged.map((p, i) => ({ id: ids[i]!, path: p })), target: null },
          })
          return true
        }
        const onMove = (e: Event) => {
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
        const end = () => {
          doc.removeEventListener('pointermove', onMove, true)
          doc.removeEventListener('pointerup', onUp, true)
          doc.removeEventListener('pointercancel', onCancel, true)
          doc.removeEventListener('keydown', onKey, true)
          win?.removeEventListener('blur', onCancel)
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
          if (started && getState().dragging) dispatchMeta(editor(), { dragging: null })
        }
        const onUp = (e: Event) => {
          const m = e as MouseEvent
          if (!started) {
            end()
            activate(block, { anchor: info.anchor?.() ?? null, source: 'pointer' })
            return
          }
          last = { x: m.clientX, y: m.clientY }
          update()
          const target = getState().dragging?.target ?? null
          const from = dragged
          end()
          if (getState().dragging) dispatchMeta(editor(), { dragging: null })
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
        session = { cancel }
      },
    }
  },
  state: {
    init: (): BlockHandleState => ({ hover: null, dragging: null, via: null }),
    apply: (tr, prev, ctx): BlockHandleState => {
      let next = prev
      if (tr.docChanged) {
        const hover = next.hover && mapRef(next.hover, tr)
        let dragging = next.dragging
        if (dragging) {
          const blocks = dragging.blocks.map((b) => mapRef(b, tr))
          dragging = blocks.every((b) => b) ? { blocks: blocks as BlockRef[], target: null } : null
        }
        if (!sameRef(hover, next.hover) || dragging !== next.dragging) next = { ...next, hover, dragging }
      }
      const meta = tr.meta[NAME] as Partial<BlockHandleState> | undefined
      if (meta) return { ...next, ...meta }
      if (next.dragging) return next
      const origin = tr.meta.origin
      const editor = ctx.editor as AnyEditor
      if (tr.docChanged && (origin === 'input' || origin === 'paste')) {
        return next.hover === null && next.via === 'hidden' ? next : { ...next, hover: null, via: 'hidden' }
      }
      if ((next.via === 'caret' || next.via === 'hidden') && !selectionEquals(tr.selection, tr.before.selection)) {
        const hover = caretBlock(editor, tr)
        return sameRef(hover, next.hover) && next.via === 'caret' ? next : { ...next, hover, via: 'caret' }
      }
      return next
    },
  },
  keymap: (ctx): Record<string, () => boolean> =>
    ctx.options.keyboard
      ? {
          'Mod-Shift-ArrowUp': () => ctx.commands.moveBlockUp(),
          'Mod-Shift-ArrowDown': () => ctx.commands.moveBlockDown(),
        }
      : {},
  onMount: (ctx, view) => {
    const editor = ctx.editor as AnyEditor
    const doc = view.root.ownerDocument
    const onPointerMove = (e: Event) => {
      const s = ctx.getState()
      if (s.dragging || view.composing) return
      const m = e as MouseEvent
      const block = blockAtCoords(view, m.clientX, m.clientY)
      if (block) {
        if (!sameRef(block, s.hover) || s.via !== 'pointer') dispatchMeta(editor, { hover: block, via: 'pointer' })
        return
      }
      if (s.via !== 'pointer') return
      const focused = view.root.contains(doc.activeElement)
      dispatchMeta(editor, focused ? { hover: caretBlock(editor, editor.state), via: 'caret' } : { hover: null, via: null })
    }
    const onCompositionStart = () => {
      const s = ctx.getState()
      if (s.hover !== null || s.via !== 'hidden') dispatchMeta(editor, { hover: null, via: 'hidden' })
    }
    doc.addEventListener('pointermove', onPointerMove)
    view.root.addEventListener('compositionstart', onCompositionStart)
    return () => {
      ctx.storage?.cancelDrag()
      doc.removeEventListener('pointermove', onPointerMove)
      view.root.removeEventListener('compositionstart', onCompositionStart)
    }
  },
  onFocus: (ctx) => {
    const s = ctx.getState()
    if (s.via === 'pointer' || s.dragging) return
    const editor = ctx.editor as AnyEditor
    const hover = caretBlock(editor, editor.state)
    if (!sameRef(hover, s.hover) || s.via !== 'caret') dispatchMeta(editor, { hover, via: 'caret' })
  },
  onBlur: (ctx, e) => {
    const s = ctx.getState()
    if (s.via !== 'caret' && s.via !== 'hidden') return
    const to = e.relatedTarget as Element | null
    if (to && typeof to.closest === 'function' && to.closest(`[${HANDLE_ATTR}]`)) return
    dispatchMeta(ctx.editor as AnyEditor, { hover: null, via: null })
  },
})
