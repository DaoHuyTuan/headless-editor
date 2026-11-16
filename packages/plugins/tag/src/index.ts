/**
 * Tag inline atom (`@penline/tag`); React views in `@penline/tag/react`. The plugin name is `tag`.
 *
 * Stable `data-*` attributes (view): `data-penline-tag` on the root `<span>`, `data-color` when the tag
 * has a color, `data-selected` when node-selected. Suggestion popup (a separate view root, portalled to
 * `document.body`): `data-penline-tag-suggestion` and `data-open` on the popup, `data-selected` on the
 * highlighted item, `data-create` on the create item. HTML output:
 * `<span data-penline-tag data-id="…" data-color="…">#label</span>` (`data-id` and `data-color` only when
 * set; `options.HTMLAttributes` is merged first, the data-driven attributes win). The open trigger
 * range is decorated with the class `penline-tag-query`.
 *
 * Parts: tag view `label`; suggestion `popup`, `list`, `item` (`classNames.root` and `classNames.popup`
 * both class the popup). Parts and hooks are @experimental. See docs/plugin-authoring.md.
 */
import { z } from 'zod'
import {
  createId,
  definePlugin,
  findTrigger,
  getNode,
  isElement,
  isText,
  mergeAttrs,
  pointEquals,
  single,
  transformPoint,
  type Command,
  type Decoration,
  type DeepReadonly,
  type Doc,
  type Editor,
  type EditorState,
  type HTMLAttributes,
  type Point,
  type PluginContext,
  type Range,
  type Registry,
  type Transaction,
} from '@penline/core'

/**
 * The palette of named tag colors. A view maps them to CSS (the default view sets `data-color` to the
 * name; style it with `[data-penline-tag][data-color=red]`). Any other color must be a safe CSS color
 * (`isSafeTagColor`).
 */
export const TAG_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'] as const

/** A palette name (`TAG_COLORS`), or a CSS color accepted by `isSafeTagColor`. */
export type TagColor = (typeof TAG_COLORS)[number] | (string & {})

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
/** The longest color string accepted; checked before any regex runs. */
const MAX_COLOR_LENGTH = 64

/**
 * The functional-color grammar: three or four numbers (optional sign, decimals, a unit), each one
 * after a separator (a comma or slash with optional spaces, or spaces). Unambiguous, so linear on any
 * input (no ReDoS): a number must end before the next separator. No nested function, `url()` or `;`.
 * @internal Exported for tests.
 */
export const TAG_COLOR_FUNC =
  /^(?:rgba?|hsla?)\(\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|deg|turn|rad|grad)?(?:(?:\s*[,/]\s*|\s+)[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|deg|turn|rad|grad)?){2,3}\s*\)$/i

/**
 * Whether `color` is a tag color: a `TAG_COLORS` name, a hex color (`#rgb`, `#rgba`, `#rrggbb`,
 * `#rrggbbaa`) or an `rgb()` / `rgba()` / `hsl()` / `hsla()` of three or four plain numbers, at most 64
 * characters. Anything else (other names, `var()`, `calc()`, `url()`, a `;`) is rejected, so a color
 * is safe to put in a style. Runs in linear time on any input (pasted HTML reaches it).
 */
export function isSafeTagColor(color: unknown): color is TagColor {
  if (typeof color !== 'string' || color.length > MAX_COLOR_LENGTH) return false
  return (TAG_COLORS as readonly string[]).includes(color) || HEX.test(color) || TAG_COLOR_FUNC.test(color)
}

/** A tag offered by the suggestion popup, or passed to `insertTag`. */
export interface TagItem {
  id?: string
  label: string
  color?: TagColor
}

/**
 * The `data` of a tag node: `label` is shown as `#label`; `id` and `color` are optional (omitted, never
 * `undefined`). A tag made with "Create" has only a label.
 */
// A type (not an interface) so it is assignable to core's JSON `Data`.
export type TagData = {
  id?: string
  label: string
  color?: TagColor
}

export interface TagOptions {
  /**
   * Returns the tags matching `query` (the text typed after the trigger, possibly empty). Called on
   * every query change; only the response to the latest query is shown. A rejection (or a throw)
   * closes the popup quietly. Without it, the popup offers only the create entry (and with
   * `allowCreate` false, typing the trigger opens nothing). It should include the exact match when one
   * exists: the create entry is hidden only by a returned item with the same label (`createLabel` of
   * the query, compared trimmed, NFC-normalized and lowercased).
   */
  items: ((query: string) => Promise<TagItem[]>) | undefined
  /**
   * Whether the popup offers "Create #label" (as its last entry) once the current query resolved:
   * `label` is `createLabel(query)` (trailing `.,;:!?)` stripped, NFC), offered when not empty and no
   * returned item has it as its label. Default true.
   */
  allowCreate: boolean
  /**
   * Called with the label after a committed tr created a tag through the create entry or `createTag`
   * (never from `can()`, nor on undo / redo). A throw is reported with `console.error`; the tag stays.
   * Must be idempotent: it can be called for a label that already exists (when `items` did not return
   * it, or the user created the same label twice).
   */
  onCreate: ((label: string) => void) | undefined
  /**
   * The text that opens the suggestion popup. Default `'#'`. Meant to be one character (as mention's
   * trigger; see `MentionOptions.trigger` for longer ones); must not contain whitespace. Input only:
   * tags always render and parse as `#label` (HTML, plain text, the view).
   */
  trigger: string
  /** Extra attributes merged into the `<span>`; `data-penline-tag`, `data-id` and `data-color` win. */
  HTMLAttributes: HTMLAttributes
}

/**
 * The suggestion popup's state (plugin state `tag`). It changes only through trs carrying the meta
 * `tag` (`TagMeta`); between those, doc changes just map `range` and `dismissed`.
 */
export interface TagState {
  open: boolean
  /** The text between the trigger and the caret. */
  query: string
  /** From the trigger to the caret while open, else null. */
  range: Range | null
  /** The tags returned for `query` (empty until its response arrives). */
  items: TagItem[]
  /**
   * The label the create entry offers (the entry after `items`, at index `items.length`), or null
   * when none is offered (see `TagOptions.allowCreate`). Null while the query's results are pending.
   */
  create: string | null
  /**
   * The highlighted entry: an index into `items`, `items.length` for the create entry, or -1 for none
   * (the create entry alone is not highlighted until the user moves to it; see the Enter policy).
   */
  index: number
  /** Incremented on every query change; a response is applied only while it still matches. */
  requestId: number
  /** Whether the response to the current query (`requestId`) is still awaited. False when closed. */
  pending: boolean
  /**
   * The triggers the user closed (Esc, the caret leaving it, a space typed), keyed by their
   * position (mapped through doc changes). A dismissed trigger never reopens; one typed again does.
   */
  dismissed: readonly Range[]
}

/** Meta (key `tag`) of the trs that change `TagState`. `created` marks the tr that created a tag. */
export type TagMeta =
  | { type: 'open'; range: Range; query: string }
  | { type: 'results'; requestId: number; items: TagItem[] }
  | { type: 'move'; delta: 1 | -1 }
  | { type: 'close'; dismiss?: boolean; created?: string }

export interface TagStorage {
  /**
   * Recomputes the trigger before the caret and opens, updates or closes the popup accordingly,
   * asking `items` when the query changed. Called after every committed doc or selection change.
   */
  refresh(): void
}

/** Class of the inline decoration over the open trigger range (`#query`). */
export const TAG_QUERY_CLASS = 'penline-tag-query'

/** The number of entries of an open popup: the items plus the create entry. */
export const entryCount = (st: TagState): number => st.items.length + (st.create !== null ? 1 : 0)

type Ctx = PluginContext<TagOptions, TagState>

const CLOSED: Omit<TagState, 'requestId' | 'dismissed'> = {
  open: false,
  query: '',
  range: null,
  items: [],
  create: null,
  index: 0,
  pending: false,
}

const initState = (): TagState => ({ ...CLOSED, requestId: 0, dismissed: [] })

const runtimes = new WeakMap<Editor, { destroyed: boolean }>()

function runtimeOf(editor: Editor): { destroyed: boolean } {
  let rt = runtimes.get(editor)
  if (!rt) runtimes.set(editor, (rt = { destroyed: false }))
  return rt
}

function report(error: unknown): void {
  console.error('@penline/tag:', error)
}

const validLabel = (label: unknown): label is string => typeof label === 'string' && label.trim().length > 0

/** The node data of `item`: the label, plus `id` and `color` when valid (an unsafe color is dropped). */
export function tagData(item: { id?: unknown; label?: unknown; color?: unknown }): TagData | null {
  if (!validLabel(item.label)) return null
  const data: TagData = { label: item.label }
  if (typeof item.id === 'string' && item.id.length > 0) data.id = item.id
  if (isSafeTagColor(item.color)) data.color = item.color
  return data
}

function rangeEquals(a: Range | null, b: Range | null): boolean {
  if (a === null || b === null) return a === b
  return pointEquals(a.start, b.start) && pointEquals(a.end, b.end)
}

function mapPoint(point: Point, tr: Transaction): Point | null {
  let p: Point | null = point
  for (const op of tr.ops) {
    if (!p) return null
    if (op.type !== 'set_selection') p = transformPoint(p, op)
  }
  return p
}

function mapRange(range: Range | null, tr: Transaction): Range | null {
  if (!range || !tr.docChanged) return range
  const start = mapPoint(range.start, tr)
  const end = mapPoint(range.end, tr)
  return start && end ? { start, end } : null
}

/** `range` while the text at its start still begins with the trigger, else null (the trigger is gone). */
function triggerAt(doc: DeepReadonly<Doc>, range: Range | null, trigger: string): Range | null {
  if (!range) return null
  try {
    const node = getNode(doc as Doc, range.start.path)
    return isText(node) && node.text.startsWith(trigger, range.start.offset) ? range : null
  } catch {
    return null
  }
}

/** Whether the nearest block around `path` does not allow `type` (a code block, any text-only block). */
function inTextOnlyBlock(doc: DeepReadonly<Doc>, registry: Registry, path: readonly number[], type: string): boolean {
  for (let depth = path.length - 1; depth >= 1; depth--) {
    let node
    try {
      node = getNode(doc as Doc, path.slice(0, depth))
    } catch {
      return false
    }
    if (!isElement(node)) continue
    const spec = registry.node(node.type)
    if (spec?.kind === 'inline') continue
    return !!spec && !registry.allowsInline(node.type, type)
  }
  return false
}

const isDismissed = (dismissed: readonly Range[], start: Point) => dismissed.some((d) => pointEquals(d.start, start))

function dismiss(dismissed: readonly Range[], range: Range | null): readonly Range[] {
  return range && !isDismissed(dismissed, range.start) ? [...dismissed, range] : dismissed
}

function mapDismissed(dismissed: readonly Range[], tr: Transaction, trigger: string): readonly Range[] {
  if (dismissed.length === 0) return dismissed
  const next: Range[] = []
  for (const d of dismissed) {
    const mapped = triggerAt(tr.doc, mapRange(d, tr), trigger)
    if (mapped && !isDismissed(next, mapped.start)) next.push(mapped)
  }
  return next.length === dismissed.length && next.every((r, i) => rangeEquals(r, dismissed[i]!)) ? dismissed : next
}

const TRAILING_PUNCTUATION = '.,;:!?)'

/**
 * The label a created tag gets from `raw` (a query, or `createTag`'s argument): NFC-normalized,
 * trimmed, trailing punctuation (`.,;:!?)`) stripped, so `#urgent!` creates `urgent`. Null when nothing
 * is left.
 */
export function createLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.normalize('NFC').trim()
  let end = s.length
  // A loop, not a regex: linear on a long run of punctuation.
  while (end > 0 && TRAILING_PUNCTUATION.includes(s[end - 1]!)) end--
  const label = s.slice(0, end).trim()
  return label.length > 0 ? label : null
}

/** The key of the exact-match check: trimmed, NFC-normalized, lowercased. */
const labelKey = (label: string) => label.trim().normalize('NFC').toLowerCase()

/**
 * The label the create entry offers for `query` and its results, or null: none when an item's label
 * matches it (`labelKey`), so `items` should return the exact match when one exists.
 */
function createFor(options: TagOptions, query: string, items: readonly TagItem[]): string | null {
  if (options.allowCreate === false) return null
  const label = createLabel(query)
  if (label === null) return null
  const key = labelKey(label)
  return items.some((i) => labelKey(i.label) === key) ? null : label
}

/**
 * Whether Enter accepts the highlighted entry: results in, a non-empty query, and an entry
 * highlighted (the create entry alone is highlighted only once the user moves to it). Otherwise Enter
 * goes to the editor, so `#42⏎` or `issue #⏎` makes a new line.
 */
const enterAccepts = (st: TagState) => !st.pending && st.query !== '' && st.index >= 0 && st.index < entryCount(st)

function applyMeta(tr: Transaction, prev: TagState, options: TagOptions): TagState {
  const trigger = options.trigger
  let state = prev
  if (tr.docChanged) {
    const range = mapRange(prev.range, tr)
    const dismissed = mapDismissed(prev.dismissed, tr, trigger)
    if (!rangeEquals(range, prev.range) || dismissed !== prev.dismissed) state = { ...prev, range, dismissed }
  }
  const meta = tr.meta.tag as TagMeta | undefined
  if (typeof meta !== 'object' || meta === null) return state
  switch (meta.type) {
    case 'open': {
      // The caret went straight from the open trigger to another one: the first one is dismissed.
      const hop = state.open && state.range !== null && !pointEquals(state.range.start, meta.range.start)
      const changed = !state.open || hop || meta.query !== state.query
      return {
        open: true,
        query: meta.query,
        range: meta.range,
        items: changed ? [] : state.items,
        create: changed ? null : state.create,
        index: changed ? 0 : state.index,
        requestId: changed ? state.requestId + 1 : state.requestId,
        pending: changed ? true : state.pending,
        dismissed: hop ? dismiss(state.dismissed, triggerAt(tr.doc, state.range, trigger)) : state.dismissed,
      }
    }
    case 'results':
      if (!state.open || meta.requestId !== state.requestId) return state
      // The first item is highlighted; the create entry never is by default (-1 when it is alone).
      return {
        ...state,
        items: meta.items,
        create: createFor(options, state.query, meta.items),
        index: meta.items.length > 0 ? 0 : -1,
        pending: false,
      }
    case 'move': {
      const n = entryCount(state)
      if (!state.open || n === 0) return state
      if (state.index < 0) return { ...state, index: meta.delta > 0 ? 0 : n - 1 }
      return { ...state, index: (((state.index + meta.delta) % n) + n) % n }
    }
    case 'close':
      return {
        ...CLOSED,
        requestId: state.requestId,
        dismissed: meta.dismiss ? dismiss(state.dismissed, triggerAt(tr.doc, state.range, trigger)) : state.dismissed,
      }
    default:
      return state
  }
}

/** Dispatches a bookkeeping tr: meta only (no ops), outside history. */
function dispatchMeta(editor: Editor, meta: TagMeta): void {
  const tr = editor.createTransaction()
  tr.meta.origin = 'plugin'
  tr.meta.addToHistory = false
  tr.setMeta('tag', meta)
  editor.dispatch(tr)
}

/** Marks a command's tr as a bookkeeping tr (a no-op `set_selection` so the bound command dispatches it). */
function metaCommand(tr: Transaction, meta: TagMeta): true {
  tr.meta.addToHistory = false
  tr.setMeta('tag', meta)
  tr.apply({ type: 'set_selection', selection: tr.selection, prevSelection: tr.selection })
  return true
}

/**
 * Replaces the open trigger at every caret whose text before it is the main caret's trigger plus query
 * (the same `findTrigger` match, in a block taking inline content); the other ranges are untouched.
 * Each copy gets its own id.
 */
function insertAtTriggers(ctx: Ctx, tr: Transaction, data: TagData, query: string): boolean {
  let inserted = false
  tr.forEachRange((range, t) => {
    const at: EditorState = { ...t.before, doc: t.doc, selection: single(range) }
    const match = findTrigger(at, { char: ctx.options.trigger, registry: t.registry })
    if (!match || match.query !== query || inTextOnlyBlock(t.doc, t.registry, match.range.start.path, ctx.name)) return
    // The space takes the trigger text's marks, as the single-range path's insertText takes the caret's.
    const lead = getNode(t.doc, match.range.start.path)
    const marks = isText(lead) ? lead.marks.map((m) => ({ ...m, data: JSON.parse(JSON.stringify(m.data)) })) : []
    t.insertFragment(
      [
        { id: createId(), type: ctx.name, data: { ...data }, children: [] },
        { text: ' ', marks },
      ],
      match.range,
    )
    inserted = true
  })
  return inserted && tr.rejected === null && tr.docChanged
}

/**
 * Replaces the open trigger range (or the selection) with a tag of `data`, adds a space, closes. With
 * several ranges the popup's trigger is the main caret's: it is replaced at every caret with the same
 * trigger and query, the other ranges are left alone. Without an open popup the tag goes to every
 * range. `created` marks the tr for `onCreate`.
 */
function insertData(ctx: Ctx, tr: Transaction, data: TagData | null, created?: string): boolean {
  if (!data) return false
  const st = ctx.getState()
  const close: TagMeta = created === undefined ? { type: 'close' } : { type: 'close', created }
  if (st.open && st.range && tr.selection && tr.selection.ranges.length > 1) {
    if (!insertAtTriggers(ctx, tr, data, st.query)) return false
    tr.setMeta('tag', close)
    return true
  }
  if (st.open && st.range) tr.setSelection(single({ anchor: st.range.start, focus: st.range.end }))
  tr.insertInlineNode({ id: createId(), type: ctx.name, data: { ...data }, children: [] })
  // Not inserted (text-only block, no selection) or invalid data: nothing to do.
  if (tr.rejected !== null || !tr.docChanged) return false
  tr.insertText(' ')
  tr.setMeta('tag', close)
  return tr.rejected === null
}

function createData(raw: unknown): TagData | null {
  const label = createLabel(raw)
  return label === null ? null : { label }
}

function fetchFor(ctx: Ctx, rt: { destroyed: boolean }, query: string, requestId: number): void {
  const items = ctx.options.items
  if (typeof items !== 'function') {
    // No items source: the popup offers only the create entry, at once.
    dispatchMeta(ctx.editor, { type: 'results', requestId, items: [] })
    return
  }
  let request: Promise<TagItem[]>
  try {
    request = Promise.resolve(items(query))
  } catch (error) {
    request = Promise.reject(error)
  }
  const current = () => {
    if (rt.destroyed) return false
    const st = ctx.getState()
    return st.open && st.requestId === requestId
  }
  void request
    .then(
      (list) => {
        if (!current()) return
        const valid = Array.isArray(list) ? list.filter((i): i is TagItem => !!i && validLabel(i.label)) : []
        dispatchMeta(ctx.editor, { type: 'results', requestId, items: valid })
      },
      () => {
        if (current()) dispatchMeta(ctx.editor, { type: 'close' })
      },
    )
    .catch(report)
}

function refresh(ctx: Ctx): void {
  const rt = runtimeOf(ctx.editor)
  if (rt.destroyed) return
  const editor = ctx.editor
  const state = editor.state
  const st = ctx.getState()
  const { trigger, items, allowCreate } = ctx.options
  const enabled = typeof items === 'function' || allowCreate !== false
  let match =
    editor.view && enabled && typeof trigger === 'string' && trigger.length > 0
      ? findTrigger(state, { char: trigger, registry: editor.registry })
      : null
  if (match && inTextOnlyBlock(state.doc, editor.registry, match.range.start.path, ctx.name)) match = null
  if (match && isDismissed(st.dismissed, match.range.start)) match = null

  if (!match) {
    if (st.open) dispatchMeta(editor, { type: 'close', dismiss: true })
    return
  }
  if (st.open && st.query === match.query && rangeEquals(st.range, match.range)) return
  dispatchMeta(editor, { type: 'open', range: match.range, query: match.query })
  const next = ctx.getState()
  if (next.open && next.requestId !== st.requestId) fetchFor(ctx, rt, match.query, next.requestId)
}

/** Closes the popup without dismissing its trigger (blur, unmount). */
function closeQuietly(ctx: Ctx): void {
  if (runtimeOf(ctx.editor).destroyed || !ctx.getState().open) return
  dispatchMeta(ctx.editor, { type: 'close' })
}

/** Accepts the highlighted entry (an item, or the create entry), else the first entry. */
function accept(ctx: Ctx, tr: Transaction): boolean {
  const st = ctx.getState()
  if (!st.open) return false
  const index = st.index >= 0 ? st.index : 0
  const item = st.items[index]
  if (item) return insertData(ctx, tr, tagData(item))
  if (index === st.items.length && st.create !== null) {
    const data = createData(st.create)
    return insertData(ctx, tr, data, data?.label)
  }
  return false
}

const dataSchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().refine(validLabel, 'a tag needs a label'),
  color: z.string().refine(isSafeTagColor, 'unsafe tag color').optional(),
})

/**
 * Tag: an inline atom `{ id?, label, color? }` shown as `#label`, and a `#` suggestion popup (plugin
 * state, see `TagState`) fed by the async `items` option, with a "Create #query" entry (`allowCreate`).
 * It follows mention's popup behaviour: typing the trigger at a line start or after whitespace opens
 * it (not in a text-only block such as a code block); while it has entries or the current query's
 * results are pending, ArrowUp / ArrowDown / Tab go to the popup (no-ops while pending); once resolved
 * with no entry they are left to the editor. Esc, a space, the caret leaving the trigger, a blur or an
 * unmount close it.
 *
 * Enter policy (so `#42⏎` or `issue #⏎` makes a new line): Enter accepts only when the query is not
 * empty, its results are in, and an entry is highlighted. The first item is highlighted by default;
 * the create entry never is, so when it is the only entry Enter goes to the editor until the user
 * moves to it with ArrowUp / ArrowDown. Tab and a click accept (Tab takes the first entry when none is
 * highlighted).
 *
 * `#` at the start of a line is plain text otherwise: no plugin defines a Markdown heading input rule
 * on `# `. A space right after the trigger closes the popup, so a future heading rule on `# ` would
 * still see its input.
 *
 * Other suggestion popups (mention's `@`, a slash menu's `/`): the core does not arbitrate, each
 * plugin keeps its own state. They never open together: `findTrigger` only matches the trigger that
 * starts the word before the caret (at a line start or after whitespace, with no space in the query),
 * so with distinct one-character triggers at most one matches. Keys go to the open one only, since a
 * closed popup leaves them alone.
 *
 * Several ranges: the popup follows the main caret. Accepting replaces the trigger at every caret
 * with the same trigger and query; the other ranges are untouched.
 *
 * Contract for popup views: clicking an item must not move focus out of the editor (prevent the
 * default of the item's `mousedown`), because a blur closes the popup.
 */
export const tag = definePlugin({
  name: 'tag',
  // As mention (160): above the code block, so an open popup claims `insertParagraph` first.
  priority: 160,
  node: { kind: 'inline', atom: true },
  data: dataSchema,
  // A bad `id` or `color` (e.g. pasted HTML) is dropped and the tag kept; without a label, no tag.
  onInvalidData: (raw) => (typeof raw === 'object' && raw !== null ? tagData(raw) : null),
  options: {
    items: undefined,
    allowCreate: true,
    onCreate: undefined,
    trigger: '#',
    HTMLAttributes: {},
  } as TagOptions,
  commands: (ctx) => ({
    /** Inserts a tag of `item` (replacing the open trigger, else the selection) plus a space; closes the popup. */
    insertTag:
      (item: TagItem): Command =>
      ({ tr }) =>
        insertData(ctx, tr, item && typeof item === 'object' ? tagData(item) : null),
    /**
     * Inserts a new label-only tag (trimmed `label`, replacing the open trigger, else the selection)
     * plus a space, closes the popup, and calls `onCreate(label)` once committed. False for a blank label.
     */
    createTag:
      (label: string): Command =>
      ({ tr }) => {
        const data = createData(label)
        return insertData(ctx, tr, data, data?.label)
      },
    /** Closes the open popup; its trigger stays closed. */
    closeSuggestion:
      (): Command =>
      ({ tr }) =>
        ctx.getState().open && metaCommand(tr, { type: 'close', dismiss: true }),
    /** Moves the highlighted entry (wrapping, the create entry included). False when closed or empty. */
    moveSuggestion:
      (delta: 1 | -1): Command =>
      ({ tr }) => {
        const st = ctx.getState()
        return st.open && entryCount(st) > 0 && metaCommand(tr, { type: 'move', delta: delta < 0 ? -1 : 1 })
      },
    /** Inserts the highlighted item, or creates the tag of the create entry. False when closed or empty. */
    acceptSuggestion:
      (): Command =>
      ({ tr }) =>
        accept(ctx, tr),
  }),
  storage: (ctx): TagStorage => ({ refresh: () => refresh(ctx) }),
  state: {
    init: initState,
    apply: (tr, prev: TagState, ctx) => applyMeta(tr, prev, ctx.options),
  },
  handleDOMEvents: {
    keydown: (event, ctx) => {
      const e = event as KeyboardEvent
      const st = ctx.getState()
      if (!st.open || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
        return false
      const hasEntries = entryCount(st) > 0
      if (e.key === 'Enter') {
        // Enter accepts only a highlighted entry of a resolved, non-empty query (`enterAccepts`);
        // otherwise it is the editor's (a new line).
        if (!enterAccepts(st)) return false
        ctx.commands.acceptSuggestion()
        e.preventDefault()
        return true
      }
      if (!hasEntries && !st.pending && e.key !== 'Escape') return false
      if (e.key === 'ArrowDown') {
        if (hasEntries) ctx.commands.moveSuggestion(1)
      } else if (e.key === 'ArrowUp') {
        if (hasEntries) ctx.commands.moveSuggestion(-1)
      } else if (e.key === 'Tab') {
        // Tab accepts the highlighted entry, or the first one when none is (a no-op while pending).
        if (hasEntries) ctx.commands.acceptSuggestion()
      } else if (e.key === 'Escape') {
        ctx.commands.closeSuggestion()
      } else return false
      e.preventDefault()
      return true
    },
  },
  // Keyboards that send no usable keydown: the same Enter policy as the keydown (`enterAccepts`).
  onBeforeInput: (intent, ctx) => {
    if (intent.inputType !== 'insertParagraph') return false
    const st = ctx.getState()
    if (!st.open || !enterAccepts(st)) return false
    ctx.commands.acceptSuggestion()
    return true
  },
  onUpdate: (ctx, { tr }) => {
    const meta = tr.meta.tag as TagMeta | undefined
    if (meta?.type === 'close' && typeof meta.created === 'string' && typeof ctx.options.onCreate === 'function') {
      try {
        ctx.options.onCreate(meta.created)
      } catch (error) {
        report(error)
      }
    }
    ctx.storage.refresh()
  },
  onSelectionUpdate: (ctx) => ctx.storage.refresh(),
  onBlur: (ctx) => closeQuietly(ctx),
  onMount: (ctx, _view) => () => closeQuietly(ctx),
  destroy: (ctx) => {
    runtimeOf(ctx.editor).destroyed = true
  },
  // `span[data-penline-tag]`: core parse rules match tag names only, so the attribute is checked here
  // and other spans are left to the other rules. An unsafe color is dropped by `onInvalidData`.
  parseHTML: [
    {
      tag: 'span',
      getData: (el) => {
        if (!el.hasAttribute('data-penline-tag')) return false
        // Trimmed first, so surrounding whitespace does not hide the `#` prefix.
        const data: Record<string, string> = { label: (el.textContent ?? '').trim().replace(/^#/, '') }
        const id = el.getAttribute('data-id')
        const color = el.getAttribute('data-color')
        if (id) data.id = id
        if (color) data.color = color
        return data
      },
    },
  ],
  renderHTML: (node, { options }) => {
    const data = tagData(node.data) ?? { label: '' }
    return [
      'span',
      mergeAttrs(options.HTMLAttributes, {
        'data-penline-tag': '',
        ...(data.id !== undefined ? { 'data-id': data.id } : {}),
        ...(data.color !== undefined ? { 'data-color': data.color } : {}),
      }),
      `#${data.label}`,
    ]
  },
  // Where content becomes plain text (text/plain clipboard flavor, a code block): `#label`. Always `#`,
  // as in renderHTML, parseHTML and the view: `trigger` is an input setting only.
  renderText: (node) => `#${typeof node.data.label === 'string' ? node.data.label : ''}`,
  decorations: (state: EditorState, ctx): Decoration[] => {
    const st = state.pluginStates.get(ctx.name) as TagState | undefined
    if (!st?.open || !st.range) return []
    return [{ type: 'inline', from: st.range.start, to: st.range.end, attrs: { class: TAG_QUERY_CLASS } }]
  },
})
