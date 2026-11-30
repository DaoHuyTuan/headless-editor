/**
 * Block menu (`@penline/block-menu`): a behaviour-only plugin (no node) that opens a menu for a block
 * when its handle is activated (`@penline/block-handle`'s `onActivate`): "Turn into" items, Duplicate
 * and Delete by default. The plugin name is `blockMenu`. The menu's state lives in the plugin storage
 * (`getState` / `subscribe`), not in the editor state. The React menu is in `@penline/block-menu/react`.
 *
 * A `command` item runs on one tr (`editor.chain().command(...)`): one undo step, and a failing item
 * changes nothing.
 */
import {
  comparePath,
  createId,
  createSelection,
  definePlugin,
  findPathById,
  getNode,
  isElement,
  mainRange,
  nodeSelection,
  single,
  toRange,
  type AnyPlugin,
  type Command,
  type CommandProps,
  type Data,
  type DeepReadonly,
  type Doc,
  type Editor,
  type ElementNode,
  type Node,
  type Path,
  type Point,
  type Registry,
  type SelectionRange,
  type Transaction,
} from '@penline/core'
import { childrenAt, editableTextEntries, isOpaque, mapSince, typeAt, validAt, validContent } from '@penline/core/internal'
import { blocksToMove, isHandleBlock, type BlockHandleStorage, type BlockRef } from '@penline/block-handle'

type AnyEditor = Editor<readonly AnyPlugin[]>
type ReadDoc = DeepReadonly<Doc>
type ReadEl = DeepReadonly<ElementNode>
type LooseCommands = Record<string, ((...args: unknown[]) => boolean) | undefined>

const NAME = 'blockMenu'

/** The block a menu acts on: the activated block, and the blocks its actions apply to. */
export interface BlockMenuTarget extends BlockRef {
  /**
   * The blocks the actions apply to, in document order: the main range's run of sibling blocks when it
   * holds the activated block and spans several (`blocksToMove`), else that block alone.
   */
  blocks: readonly BlockRef[]
}

/** One entry of the menu. */
export interface BlockMenuItem {
  /** Unique among the items (React key, item id). */
  id: string
  /** Shown, and matched against the query. */
  title: string
  /** A short text or glyph shown before the title (the default menu renders it as text). */
  icon?: string
  /** Items of one group are shown together under this label, groups in first-appearance order. */
  group?: string
  /** Extra words the query matches. */
  keywords?: readonly string[]
  /**
   * The item's action as a `Command` (the preferred form; it wins over `run`), run on one tr by
   * `editor.chain().command(...)`: one undo step. When it returns false, throws (reported) or leaves
   * the tr rejected, nothing is dispatched. Find the blocks in `tr.doc` (`target` paths are those of
   * when the menu was built; ids are stable), and edit `tr` only (directly or through `props.commands`).
   */
  command?: (target: BlockMenuTarget) => Command
  /** Runs the item imperatively (when it has no `command`). Return false when it could not apply. */
  run?: (editor: AnyEditor, target: BlockMenuTarget) => boolean | void
}

/** The items: a fixed list, or a function of the block and the default items (to add, remove, reorder). */
export type BlockMenuItems =
  | readonly BlockMenuItem[]
  | ((ctx: { editor: AnyEditor; block: BlockMenuTarget; defaults: readonly BlockMenuItem[] }) => readonly BlockMenuItem[])

export interface BlockMenuOptions {
  /** Default `({ defaults }) => defaults` (`defaultBlockMenuItems`). */
  items: BlockMenuItems
  /** Picks the items matching the query, in the order to show (they are then grouped). Default `filterBlockMenuItems`. */
  filter: (items: readonly BlockMenuItem[], query: string) => readonly BlockMenuItem[]
}

/** The menu's state (`storage.blockMenu.getState()`): a new object on each change. */
export interface BlockMenuState {
  open: boolean
  /** The block the menu is open for (paths kept current through doc changes); null while closed. */
  block: BlockMenuTarget | null
  /** Where to show the menu: the handle's viewport rect, or null (use the block's). */
  anchor: DOMRect | null
  /** How the menu was opened; null while closed. */
  source: 'pointer' | 'keyboard' | null
  /** The filter text (empty when opened). */
  query: string
  /** The items matching `query`, grouped. */
  items: readonly BlockMenuItem[]
  /** The highlighted item (0 when there is none). */
  index: number
}

export interface BlockMenuStorage {
  getState(): BlockMenuState
  /** Calls `listener` after each state change; returns its remover (for `useSyncExternalStore`). */
  subscribe(listener: () => void): () => void
  /**
   * Opens the menu for `block` (found by id when its path is stale): its items are built now (the
   * `items` option). False when the block is not in the doc. The handle's activation calls it.
   */
  open(block: BlockRef, info?: { anchor?: DOMRect | null; source?: 'pointer' | 'keyboard' }): boolean
  /**
   * Closes the menu. With `focus`, gives the focus back: to the block's handle when the menu was
   * opened by keyboard (`blockHandle.focusHandle(block)`), else (or when that fails) to the editor.
   */
  close(options?: { focus?: boolean }): void
  /** Filters the items (`filter` option); the highlight goes back to the first. */
  setQuery(query: string): void
  /** Moves the highlight by `delta`, wrapping. */
  move(delta: number): void
  /** Highlights item `index` (clamped). */
  setIndex(index: number): void
  /**
   * Runs item `index` (default the highlighted one) on the menu's block (`runBlockMenuItem`). When it
   * applied, closes the menu and focuses the editor; when not, the menu stays open. False then.
   */
  select(index?: number): boolean
}

// --- helpers ---

function report(error: unknown): void {
  console.error('@penline/block-menu:', error)
}

const parentOf = (path: Path): Path => path.slice(0, -1)
const lastOf = (path: Path): number => path[path.length - 1]!

function elementAt(doc: ReadDoc, path: Path): ReadEl | null {
  if (path.length === 0) return null
  try {
    const n = getNode(doc, path)
    return isElement(n) ? (n as ReadEl) : null
  } catch {
    return null
  }
}

/** `ref` in `doc`: at its path when the id matches, else wherever its id is; null when gone. */
function locate(doc: ReadDoc, ref: BlockRef): Path | null {
  if (elementAt(doc, ref.path)?.id === ref.id) return [...ref.path]
  return findPathById(doc, ref.id)
}

/**
 * The paths of the target's blocks in `doc`: the run of `target.blocks` when they are all there and
 * still contiguous siblings in order, else the activated block alone; null when that one is gone.
 */
export function targetPaths(doc: ReadDoc, target: BlockMenuTarget): Path[] | null {
  const main = locate(doc, target)
  if (!main) return null
  const run = (target.blocks.length > 0 ? target.blocks : [target]).map((b) => locate(doc, b))
  if (run.length > 1 && run.every((p) => p !== null)) {
    const paths = run as Path[]
    const parent = parentOf(paths[0]!).join()
    const contiguous = paths.every((p, i) => parentOf(p).join() === parent && lastOf(p) === lastOf(paths[0]!) + i)
    if (contiguous && paths.some((p) => p.join() === main.join())) return paths
  }
  return [main]
}

const textEntries = (el: ReadEl, registry: Registry) => [...editableTextEntries(el, registry)]

/** The start (or end) of the first (last) editable text of the block at `path`, or null. */
function edgeOf(doc: ReadDoc, registry: Registry, path: Path, edge: 'start' | 'end'): Point | null {
  const el = elementAt(doc, path)
  if (!el || isOpaque(el, registry)) return null
  const texts = textEntries(el, registry)
  const entry = edge === 'start' ? texts[0] : texts[texts.length - 1]
  if (!entry) return null
  const [text, rel] = entry
  return { path: [...path, ...rel], offset: edge === 'start' ? 0 : text.text.length }
}

/** Puts the caret at the start (end) of the block at `path`, or selects it when opaque. False when neither applies. */
function caretAt(tr: Transaction, path: Path, edge: 'start' | 'end'): boolean {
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
  const point = edgeOf(tr.doc, tr.registry, path, edge)
  if (!point) return false
  tr.setSelection(single({ anchor: point, focus: point }))
  return true
}

/** The range from the start of the run's first editable text to the end of its last; null when there is none. */
function runRange(doc: ReadDoc, registry: Registry, run: readonly Path[]): SelectionRange | null {
  for (const p of run) {
    const el = elementAt(doc, p)
    if (!el || isOpaque(el, registry)) return null
  }
  const anchor = edgeOf(doc, registry, run[0]!, 'start')
  const focus = edgeOf(doc, registry, run[run.length - 1]!, 'end')
  return anchor && focus ? { anchor, focus } : null
}

/** Maps the selection the tr had at op `from` through the ops since (selection ops aside), else collapses the current one. */
function restoreSelection(tr: Transaction, saved: Transaction['selection'], from: number): void {
  if (!saved) return
  const ranges: SelectionRange[] = []
  let main = 0
  saved.ranges.forEach((r, i) => {
    const mapped = mapSince(tr, r, from)
    if (!mapped) return
    if (i === saved.main) main = ranges.length
    ranges.push(mapped)
  })
  if (ranges.length > 0) {
    tr.setSelection(createSelection(ranges, main))
    return
  }
  const now = tr.selection
  if (!now) return
  const start = toRange(mainRange(now)).start
  tr.setSelection(single({ anchor: start, focus: start }))
}

/** A deep copy of `node` with a fresh id on every element. */
function freshCopy(node: DeepReadonly<Node>): Node {
  const copy = JSON.parse(JSON.stringify(node)) as Node
  const visit = (n: Node) => {
    if (!isElement(n)) return
    ;(n as ElementNode).id = createId()
    for (const child of n.children ?? []) visit(child)
  }
  visit(copy)
  return copy
}

// --- turn into ---

const LIST_TOGGLES: Record<string, string> = {
  bulletList: 'toggleBulletList',
  orderedList: 'toggleOrderedList',
  taskList: 'toggleTaskList',
}
const isList = (type: string) => Object.prototype.hasOwnProperty.call(LIST_TOGGLES, type)

function insideListItem(doc: ReadDoc, path: Path): boolean {
  for (let p = parentOf(path); p.length > 1; p = parentOf(p)) if (isList(typeAt(doc, parentOf(p)))) return true
  return false
}

/**
 * Moves the children of the nested list item at `item` into the list item holding its list, in its
 * place: the list is split around the item (the items after it go to a new list of that type after its
 * children), the item goes, and so does the list when it held only that item. `move_node` ops, so the
 * blocks keep their ids and the selection follows them. False (the caller drops the tr) when the parent
 * item or a list would be invalid.
 */
function liftIntoParentItem(tr: Transaction, item: Path): boolean {
  const list = parentOf(item)
  const owner = parentOf(list)
  const i = lastOf(item)
  const k = lastOf(list)
  const listEl = elementAt(tr.doc, list)
  const itemEl = elementAt(tr.doc, item)
  if (!listEl || !itemEl) return false
  const after = childrenAt(tr.doc, list).length - i - 1
  const kids = (itemEl.children ?? []).length
  if (after > 0) {
    tr.insertNode([...owner, k + 1], { id: createId(), type: listEl.type, data: JSON.parse(JSON.stringify(listEl.data ?? {})), children: [] })
    if (tr.rejected !== null) return false
    for (let j = 0; j < after; j++) tr.apply({ type: 'move_node', path: [...list, i + 1], newPath: [...owner, k + 1, j] })
  }
  for (let t = 0; t < kids; t++) tr.apply({ type: 'move_node', path: [...item, 0], newPath: [...owner, k + 1 + t] })
  tr.removeNode(item)
  const emptied = i === 0
  if (emptied) tr.removeNode(list)
  const lists = [...(emptied ? [] : [list]), ...(after > 0 ? [[...owner, (emptied ? k : k + 1) + kids]] : [])]
  return [owner, ...lists].every((p) => validAt(tr.doc, tr.registry, p))
}

/** Applies `type` to the textblocks the selection spans (after any unwrap). */
function applyToTextblocks(tr: Transaction, call: (name: string, ...args: unknown[]) => boolean, type: string, data?: Data): boolean {
  if (type === 'codeBlock') return call('setCodeBlock')
  if (type === 'blockquote') return call('wrapIn', 'blockquote')
  if (type === 'toggle') return call('wrapInToggle')
  if (isList(type)) {
    const sel = tr.selection
    const at = sel ? toRange(mainRange(sel)).start.path : null
    // Inside a list item, the list toggles would lift or convert that list: wrap exactly instead.
    return at && insideListItem(tr.doc, at) ? call('wrapIn', type) : call(LIST_TOGGLES[type]!)
  }
  return call('setBlockType', type, data)
}

/**
 * The command turning the target's blocks into `type` (with `data`), on one tr. The selection is first
 * set to the blocks' text (inside the tr: the editor's selection does not matter); a single wrapper
 * block is unwrapped by its own command (a list item or a list by its list toggle; a nested list item by `liftIntoParentItem`; a quote by
 * `toggleBlockquote`, a toggle by `unwrapToggle`), then `type` applies: `setBlockType` for the default
 * block and headings, `wrapIn('blockquote')` (a nested quote inside a quote), the list toggles (or
 * `wrapIn` inside a list item), `wrapInToggle`, `setCodeBlock`. A list turned into another list type is
 * converted. The selection from before is mapped back. False (no ops) when a step does not apply.
 */
export function turnIntoCommand(type: string, data?: Data): (target: BlockMenuTarget) => Command {
  return (target) => (props: CommandProps) => {
    const { tr } = props
    const commands = props.commands as unknown as LooseCommands
    const call = (name: string, ...args: unknown[]) => typeof commands[name] === 'function' && commands[name]!(...args) === true
    const run = targetPaths(tr.doc, target)
    const range = run && runRange(tr.doc, tr.registry, run)
    if (!run || !range) return false
    const els = run.map((p) => elementAt(tr.doc, p)!)
    const saved = tr.selection
    const from = tr.ops.length
    tr.setSelection(single(range))
    const reg = tr.registry
    const only = els.length === 1 ? els[0]! : null
    if (only && !reg.isTextblock(only.type)) {
      const parentType = typeAt(tr.doc, parentOf(run[0]!))
      if (isList(only.type)) {
        if (isList(type)) {
          if (type === only.type || !call(LIST_TOGGLES[type]!)) return false
        } else if (type !== reg.defaultBlock || !call(LIST_TOGGLES[only.type]!)) return false
      } else {
        let unwrapped: boolean
        if (isList(parentType)) {
          const list = parentOf(run[0]!)
          // A nested item: its blocks go into the parent item (a list toggle would only make it an outer item).
          unwrapped = list.length >= 2 && isList(typeAt(tr.doc, parentOf(parentOf(list)))) ? liftIntoParentItem(tr, run[0]!) : call(LIST_TOGGLES[parentType]!)
        }
        else if (only.type === 'blockquote') unwrapped = call('toggleBlockquote')
        else if (only.type === 'toggle') unwrapped = call('unwrapToggle')
        else return false
        if (!unwrapped || tr.rejected !== null) return false
        if (type !== reg.defaultBlock && !applyToTextblocks(tr, call, type, data)) return false
      }
    } else {
      if (!els.every((el) => reg.isTextblock(el.type))) return false
      if (!applyToTextblocks(tr, call, type, data)) return false
    }
    if (tr.rejected !== null) return false
    restoreSelection(tr, saved, from)
    return tr.rejected === null
  }
}

// --- duplicate, delete ---

/**
 * Inserts deep copies of the target's blocks (fresh ids throughout) right after the last of them, and
 * puts the caret at the start of the first copy (a node selection for an opaque one). False (no ops)
 * when the parent would not accept them.
 */
export function duplicateBlocks(target: BlockMenuTarget): Command {
  return ({ tr }) => {
    const run = targetPaths(tr.doc, target)
    if (!run) return false
    const parent = parentOf(run[0]!)
    const at = lastOf(run[run.length - 1]!) + 1
    const kids = childrenAt(tr.doc, parent)
    const copies = run.map((p) => freshCopy(getNode(tr.doc, p)))
    if (!validContent(tr.registry, typeAt(tr.doc, parent), [...kids.slice(0, at), ...copies, ...kids.slice(at)])) return false
    copies.forEach((node, i) => tr.insertNode([...parent, at + i], node as ElementNode))
    if (tr.rejected !== null) return false
    caretAt(tr, [...parent, at], 'start')
    return tr.rejected === null
  }
}

/**
 * Removes the target's blocks. A parent left invalid goes too when it has a handle itself and is not
 * isolating (the only item of a list takes its list, the only block of a quote its quote), in turn up
 * the ancestors; else the blocks are replaced by one empty default block (the only block of the doc, a
 * table cell or a toggle body). The caret goes to the start of the next block, else the end of the
 * previous one, else into that empty block. False (no ops) when no valid result exists.
 */
export function deleteBlocks(target: BlockMenuTarget): Command {
  return ({ tr, editor }) => {
    let run = targetPaths(tr.doc, target)
    if (!run) return false
    const reg = tr.registry
    let fill: ElementNode | null = null
    for (;;) {
      const parent = parentOf(run[0]!)
      const kids = childrenAt(tr.doc, parent)
      const first = lastOf(run[0]!)
      const after = lastOf(run[run.length - 1]!) + 1
      const owner = typeAt(tr.doc, parent)
      if (validContent(reg, owner, [...kids.slice(0, first), ...kids.slice(after)])) break
      if (parent.length > 0 && !reg.isIsolating(owner) && isHandleBlock(editor as AnyEditor, tr.doc, parent)) {
        run = [parent]
        continue
      }
      const empty = reg.createAndFill(reg.defaultBlock)
      if (!empty || !validContent(reg, owner, [...kids.slice(0, first), empty, ...kids.slice(after)])) return false
      fill = empty
      break
    }
    const parent = parentOf(run[0]!)
    const first = lastOf(run[0]!)
    for (let i = run.length - 1; i >= 0; i--) tr.removeNode(run[i]!)
    if (fill) tr.insertNode([...parent, first], fill)
    if (tr.rejected !== null) return false
    const count = childrenAt(tr.doc, parent).length
    const placed =
      (first < count && caretAt(tr, [...parent, first], 'start')) || (first > 0 && caretAt(tr, [...parent, first - 1], 'end'))
    if (!placed) {
      // Nothing editable next to it (atoms): the nearest editable text in the doc.
      const point = nearestPoint(tr.doc, reg, [...parent, first])
      if (point) tr.setSelection(single({ anchor: point, focus: point }))
    }
    return tr.rejected === null
  }
}

function nearestPoint(doc: ReadDoc, registry: Registry, path: Path): Point | null {
  let before: Point | null = null
  for (const [text, p] of editableTextEntries(doc, registry)) {
    if (comparePath(p, path) < 0) before = { path: p, offset: text.text.length }
    else return before ?? { path: p, offset: 0 }
  }
  return before
}

// --- default items ---

const TURN_INTO = 'Turn into'
const ACTIONS = 'Actions'

interface TurnSpec {
  type: string
  data?: Data
  /** Command names the item needs (besides the core's). */
  needs: string[]
  item: Omit<BlockMenuItem, 'command' | 'run'>
}

function turnSpecs(registry: Registry): TurnSpec[] {
  const specs: TurnSpec[] = [
    { type: registry.defaultBlock, needs: [], item: { id: 'paragraph', title: 'Text', icon: 'T', keywords: ['paragraph', 'p'], group: TURN_INTO } },
  ]
  if (registry.node('heading')) {
    for (const level of [1, 2, 3])
      specs.push({
        type: 'heading',
        data: { level },
        needs: [],
        item: { id: `heading${level}`, title: `Heading ${level}`, icon: `H${level}`, keywords: [`h${level}`, 'heading'], group: TURN_INTO },
      })
  }
  specs.push(
    { type: 'bulletList', needs: ['toggleBulletList'], item: { id: 'bulletList', title: 'Bulleted list', icon: '•', keywords: ['ul', 'bullet'], group: TURN_INTO } },
    { type: 'orderedList', needs: ['toggleOrderedList'], item: { id: 'orderedList', title: 'Numbered list', icon: '1.', keywords: ['ol', 'ordered'], group: TURN_INTO } },
    { type: 'taskList', needs: ['toggleTaskList'], item: { id: 'taskList', title: 'To-do list', icon: '☐', keywords: ['task', 'todo', 'checkbox'], group: TURN_INTO } },
    { type: 'toggle', needs: ['wrapInToggle', 'unwrapToggle'], item: { id: 'toggle', title: 'Toggle', icon: '▸', keywords: ['details', 'collapse'], group: TURN_INTO } },
    { type: 'blockquote', needs: ['toggleBlockquote'], item: { id: 'blockquote', title: 'Quote', icon: '”', keywords: ['blockquote'], group: TURN_INTO } },
    { type: 'codeBlock', needs: ['setCodeBlock'], item: { id: 'codeBlock', title: 'Code block', icon: '</>', keywords: ['code', 'pre'], group: TURN_INTO } },
  )
  return specs
}

/** Whether the run already is `type` (the item would be a no-op). */
function already(doc: ReadDoc, run: readonly Path[], type: string, data?: Data): boolean {
  const els = run.map((p) => elementAt(doc, p))
  if (els.some((el) => !el)) return true
  if (els.length === 1) {
    const el = els[0]!
    if (el.type === type && (type !== 'heading' || (el.data as { level?: unknown }).level === data?.level)) return true
    if (isList(type) && typeAt(doc, parentOf(run[0]!)) === type) return true
    return false
  }
  return els.every((el) => el!.type === type && (type !== 'heading' || (el!.data as { level?: unknown }).level === data?.level))
}

/** The target for `block`: as given when it has `blocks`, else `block` alone. */
const toTarget = (block: BlockRef | BlockMenuTarget): BlockMenuTarget =>
  'blocks' in block && Array.isArray(block.blocks) ? (block as BlockMenuTarget) : { id: block.id, path: block.path, blocks: [{ id: block.id, path: block.path }] }

/**
 * The default items for `block` (with `blocks`, for the whole run):
 * - "Turn into" (group `Turn into`): Text (the default block), Heading 1–3 (only with a `heading`
 *   node), Bulleted / Numbered / To-do list, Toggle, Quote, Code block (`turnIntoCommand`), each only
 *   when the editor has the commands it needs, the block is not that already, and
 *   `editor.can().chain()` says the command applies to that block (not to the editor's selection);
 * - Duplicate (`duplicateBlocks`) and Delete (`deleteBlocks`), group `Actions`, when they apply.
 * Every item is a `command` item.
 */
export function defaultBlockMenuItems(editor: AnyEditor, block: BlockRef | BlockMenuTarget): BlockMenuItem[] {
  const target = toTarget(block)
  const doc = editor.state.doc
  const run = targetPaths(doc, target)
  if (!run) return []
  const commands = editor.commands as unknown as LooseCommands
  const can = (command: Command) => {
    try {
      return (editor.can().chain() as unknown as { command(c: Command): { run(): boolean } }).command(command).run()
    } catch {
      return false
    }
  }
  const items: BlockMenuItem[] = []
  for (const spec of turnSpecs(editor.registry)) {
    if (spec.needs.some((name) => typeof commands[name] !== 'function')) continue
    if (already(doc, run, spec.type, spec.data)) continue
    const command = turnIntoCommand(spec.type, spec.data)
    if (!can(command(target))) continue
    items.push({ ...spec.item, command })
  }
  const actions: BlockMenuItem[] = [
    { id: 'duplicate', title: 'Duplicate', icon: '⧉', keywords: ['copy', 'clone'], group: ACTIONS, command: duplicateBlocks },
    { id: 'delete', title: 'Delete', icon: '×', keywords: ['remove'], group: ACTIONS, command: deleteBlocks },
  ]
  for (const item of actions) if (can(item.command!(target))) items.push(item)
  return items
}

const lower = (s: string) => s.toLocaleLowerCase()

/** The items whose title or one of whose keywords contains `query` (case-insensitive), in input order. */
export function filterBlockMenuItems(items: readonly BlockMenuItem[], query: string): BlockMenuItem[] {
  const q = lower(query.trim())
  if (q === '') return [...items]
  return items.filter((item) => lower(item.title).includes(q) || (item.keywords ?? []).some((k) => lower(k).includes(q)))
}

/**
 * Runs `item` on `target`: a `command` item through `editor.chain().command(...)` (one tr, one undo
 * step; nothing dispatched when it fails or throws, reported), else `run(editor, target)` (false when it
 * returned false or threw). With `dispatch: false`, answers for a `command` item without dispatching
 * (`can().chain()`), and true for a `run` item (not called).
 */
export function runBlockMenuItem(editor: AnyEditor, item: BlockMenuItem, target: BlockMenuTarget, { dispatch = true }: { dispatch?: boolean } = {}): boolean {
  if (typeof item.command === 'function') {
    const factory = item.command
    const step: Command = (props) => {
      try {
        return factory(target)(props) === true
      } catch (error) {
        report(error)
        return false
      }
    }
    try {
      const chain = (dispatch ? editor.chain() : editor.can().chain()) as unknown as { command(c: Command): { run(): boolean } }
      return chain.command(step).run()
    } catch (error) {
      report(error)
      return false
    }
  }
  if (!dispatch) return typeof item.run === 'function'
  try {
    return item.run?.(editor, target) !== false
  } catch (error) {
    report(error)
    return false
  }
}

// --- plugin ---

const isItem = (u: unknown): u is BlockMenuItem =>
  typeof u === 'object' &&
  u !== null &&
  typeof (u as BlockMenuItem).id === 'string' &&
  (u as BlockMenuItem).id.length > 0 &&
  typeof (u as BlockMenuItem).title === 'string' &&
  (typeof (u as BlockMenuItem).command === 'function' || typeof (u as BlockMenuItem).run === 'function')

function grouped(items: readonly BlockMenuItem[]): BlockMenuItem[] {
  const order = new Map<string | undefined, BlockMenuItem[]>()
  for (const item of items) {
    const key = typeof item.group === 'string' ? item.group : undefined
    const list = order.get(key)
    if (list) list.push(item)
    else order.set(key, [item])
  }
  return [...order.values()].flat()
}

const CLOSED: BlockMenuState = { open: false, block: null, anchor: null, source: null, query: '', items: [], index: 0 }

const DEFAULTS: BlockMenuOptions = {
  items: ({ defaults }) => defaults,
  filter: filterBlockMenuItems,
}

/** What the plugin's hooks need besides the public storage. */
interface Internal {
  /** Re-finds the block after a doc change: closes when it is gone, else rebuilds the items. */
  sync(): void
}
const internals = new WeakMap<BlockMenuStorage, Internal>()

/**
 * Block menu: opens a menu for a block when its handle (`@penline/block-handle`, required before it in
 * the plugin list) is activated, by registering on `storage.blockHandle.onActivate` while a view is
 * mounted (so the handle has `aria-haspopup="menu"`); activating the handle of the open block closes it. The menu acts on the activated block, or on the
 * main range's run of sibling blocks when it holds the block (`blocksToMove`). Items: the `items`
 * option (`defaultBlockMenuItems` by default), built when the menu opens and again after each doc
 * change while it is open; the menu closes when a doc change removes its block, on unmount and on
 * `destroy`. The state is in the storage (`getState` / `subscribe`); no transaction is dispatched to
 * open, filter or move the highlight.
 */
export const blockMenu = definePlugin({
  name: NAME,
  options: DEFAULTS,
  storage: (ctx): BlockMenuStorage => {
    const editor = () => ctx.editor as AnyEditor
    const subscribers = new Set<() => void>()
    let state: BlockMenuState = CLOSED
    let all: BlockMenuItem[] = []
    // The doc the items were built for: one dispatch committing several trs builds them once.
    let builtFor: ReadDoc | null = null
    const set = (next: BlockMenuState) => {
      state = next
      for (const listener of [...subscribers]) listener()
    }
    const options = () => {
      try {
        return editor().getPluginOptions<BlockMenuOptions>(NAME)
      } catch {
        return DEFAULTS
      }
    }
    const build = (target: BlockMenuTarget): BlockMenuItem[] => {
      try {
        const source = options().items
        const list =
          typeof source === 'function'
            ? source({
                editor: editor(),
                block: target,
                get defaults() {
                  return defaultBlockMenuItems(editor(), target)
                },
              })
            : source
        return Array.isArray(list) ? list.filter(isItem) : []
      } catch (error) {
        report(error)
        return []
      }
    }
    const visible = (query: string): BlockMenuItem[] => {
      try {
        const filter = options().filter
        const picked = typeof filter === 'function' ? filter(all, query) : filterBlockMenuItems(all, query)
        return grouped(Array.isArray(picked) ? picked.filter(isItem) : [])
      } catch (error) {
        report(error)
        return []
      }
    }
    const clamp = (i: number, n: number) => (n === 0 ? 0 : Math.min(Math.max(i, 0), n - 1))
    const storage: BlockMenuStorage = {
      getState: () => state,
      subscribe: (listener) => {
        subscribers.add(listener)
        return () => {
          subscribers.delete(listener)
        }
      },
      open: (block, info = {}) => {
        const ed = editor()
        const path = locate(ed.state.doc, block)
        if (!path) return false
        const ref = { id: block.id, path }
        const doc = ed.state.doc
        const blocks = blocksToMove(ed, ref).map((p) => ({ id: (elementAt(doc, p) as ReadEl).id, path: p }))
        const target: BlockMenuTarget = { ...ref, blocks }
        all = build(target)
        builtFor = doc
        set({ open: true, block: target, anchor: info.anchor ?? null, source: info.source ?? 'pointer', query: '', items: visible(''), index: 0 })
        return true
      },
      close: ({ focus = false } = {}) => {
        const was = state
        if (!was.open) return
        all = []
        builtFor = null
        set(CLOSED)
        if (!focus) return
        const handle = (editor().storage as unknown as { blockHandle?: BlockHandleStorage }).blockHandle
        if (was.source === 'keyboard' && was.block && handle?.focusHandle({ id: was.block.id, path: was.block.path })) return
        editor().view?.focus()
      },
      setQuery: (query) => {
        if (!state.open) return
        set({ ...state, query, items: visible(query), index: 0 })
      },
      move: (delta) => {
        const n = state.items.length
        if (!state.open || n === 0) return
        set({ ...state, index: (((state.index + delta) % n) + n) % n })
      },
      setIndex: (index) => {
        if (!state.open) return
        const next = clamp(index, state.items.length)
        if (next !== state.index) set({ ...state, index: next })
      },
      select: (index) => {
        const s = state
        const item = s.items[index ?? s.index]
        if (!s.open || !s.block || !item) return false
        const ok = runBlockMenuItem(editor(), item, s.block)
        if (!ok) return false
        storage.close()
        editor().view?.focus()
        return true
      },
    }
    internals.set(storage, {
      sync: () => {
        if (!state.open || !state.block) return
        const doc = editor().state.doc
        if (doc === builtFor) return
        const path = locate(doc, state.block)
        if (!path) return storage.close()
        const blocks = state.block.blocks.flatMap((b) => {
          const p = locate(doc, b)
          return p ? [{ id: b.id, path: p }] : []
        })
        const target: BlockMenuTarget = { id: state.block.id, path, blocks: blocks.length > 0 ? blocks : [{ id: state.block.id, path }] }
        all = build(target)
        builtFor = doc
        const items = visible(state.query)
        set({ ...state, block: target, items, index: clamp(state.index, items.length) })
      },
    })
    return storage
  },
  onMount: (ctx) => {
    const storage = ctx.storage!
    const handle = (ctx.editor.storage as unknown as { blockHandle?: BlockHandleStorage }).blockHandle
    const off = handle?.onActivate(({ block, anchor, source }) => {
      // The handle of the open block toggles the menu closed.
      const s = storage.getState()
      if (s.open && s.block?.id === block.id) storage.close({ focus: true })
      else storage.open(block, { anchor, source })
    })
    return () => {
      off?.()
      storage.close()
    }
  },
  onUpdate: (ctx) => {
    if (ctx.storage) internals.get(ctx.storage)?.sync()
  },
  destroy: (ctx) => {
    ctx.storage?.close()
  },
})
