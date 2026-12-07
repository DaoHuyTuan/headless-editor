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
  defineSuggestion,
  mergeAttrs,
  type AnySuggestionContext,
  type Command,
  type HTMLAttributes,
  type Suggestion,
  type SuggestionMeta,
  type SuggestionState,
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
 * The suggestion popup's state (plugin state `tag`, see `SuggestionState`): `items` are the tags
 * returned for `query`, `extras` holds the create entry's label when one is offered. It changes only
 * through trs carrying the meta `tag` (`TagMeta`); between those, doc changes just map `range` and
 * `dismissed`.
 */
export interface TagState extends SuggestionState<TagItem, string> {
  /**
   * The label the create entry offers (the entry after `items`, at index `items.length`), or null
   * when none is offered (see `TagOptions.allowCreate`). Null while the query's results are pending.
   * The same as `extras[0] ?? null`.
   */
  create: string | null
  /**
   * The highlighted entry: an index into `items`, `items.length` for the create entry, or -1 for none
   * (the create entry alone is not highlighted until the user moves to it; see the Enter policy).
   */
  index: number
}

/** Meta (key `tag`) of the trs that change `TagState`. `created` marks the tr that created a tag. */
export type TagMeta =
  | Exclude<SuggestionMeta<TagItem, string>, { type: 'close' }>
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

function createData(raw: unknown): TagData | null {
  const label = createLabel(raw)
  return label === null ? null : { label }
}

/**
 * Replaces the open trigger range (or the selection) with a tag of `data`, adds a space, closes. With
 * several ranges the popup's trigger is the main caret's: it is replaced at every caret with the same
 * trigger and query (each copy gets its own id), the other ranges are left alone. Without an open
 * popup the tag goes to every range. `created` marks the tr for `onCreate`.
 */
function insertData(ctx: AnySuggestionContext, tr: Transaction, data: TagData | null, created?: string): boolean {
  if (!data) return false
  const build = () => ({ id: createId(), type: ctx.name, data: { ...data }, children: [] })
  return suggestion.insertNode(ctx, tr, build, created === undefined ? undefined : { created })
}

/**
 * The popup: `items` feeds it (an empty list at once without it), the create entry comes last.
 * Enter policy `'highlighted'`: Enter accepts only a highlighted entry of a resolved, non-empty query,
 * so `#42⏎` or `issue #⏎` makes a new line. Tab accepts (the first entry when none is highlighted).
 */
const suggestion: Suggestion<TagItem, string> = defineSuggestion<TagItem, string, TagOptions>({
  commands: { accept: 'acceptSuggestion', move: 'moveSuggestion', close: 'closeSuggestion' },
  char: (options) => options.trigger,
  enabled: (ctx) => typeof ctx.options.items === 'function' || ctx.options.allowCreate !== false,
  isItem: (i): i is TagItem => typeof i === 'object' && i !== null && validLabel((i as TagItem).label),
  // No items source: the popup offers only the create entry, at once.
  items: (ctx, query) => (typeof ctx.options.items === 'function' ? ctx.options.items(query) : []),
  extraEntries: (ctx, query, items) => {
    const label = createFor(ctx.options, query, items)
    return label === null ? [] : [label]
  },
  select: (ctx, tr, entry): boolean => {
    if (entry.type === 'item') return insertData(ctx, tr, tagData(entry.item))
    const data = createData(entry.extra)
    return insertData(ctx, tr, data, data?.label)
  },
  enter: 'highlighted',
  tab: true,
  decorationClass: TAG_QUERY_CLASS,
})

/** `st` with `create` in step with `extras` (the same object when it already is). */
function withCreate(st: SuggestionState<TagItem, string> & { create?: string | null }): TagState {
  const create = st.extras[0] ?? null
  return st.create === create ? (st as TagState) : { ...st, create }
}

const dataSchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().refine(validLabel, 'a tag needs a label'),
  color: z.string().refine(isSafeTagColor, 'unsafe tag color').optional(),
})

/**
 * Tag: an inline atom `{ id?, label, color? }` shown as `#label`, and a `#` suggestion popup (plugin
 * state, see `TagState`; the popup is `defineSuggestion`'s) fed by the async `items` option, with a
 * "Create #query" entry (`allowCreate`). Typing the trigger at a line start or after whitespace opens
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
 * Other suggestion popups (mention's `@`, a slash menu's `/`): one is open at a time
 * (`defineSuggestion`'s arbitration: one does not open while another is open), and keys go to the
 * open one only.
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
  commands: (ctx) => {
    const popup = suggestion.commands(ctx)
    return {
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
      closeSuggestion: popup.close,
      /** Moves the highlighted entry (wrapping, the create entry included). False when closed or empty. */
      moveSuggestion: popup.move,
      /**
       * Inserts entry `index` (default the highlighted one, else the first): an item, or the tag of
       * the create entry. False when closed or empty.
       */
      acceptSuggestion: popup.accept,
    }
  },
  storage: (ctx): TagStorage => ({ refresh: () => suggestion.refresh(ctx) }),
  // Keys, Enter (`insertParagraph`), refresh on every change, close on blur and unmount, the
  // decoration over the open trigger (`TAG_QUERY_CLASS`).
  ...suggestion.spec,
  state: {
    init: (): TagState => withCreate(suggestion.spec.state.init()),
    apply: (tr, prev: TagState, ctx) => withCreate(suggestion.spec.state.apply(tr, prev, ctx)),
  },
  onUpdate: (ctx, e) => {
    const meta = e.tr.meta.tag as TagMeta | undefined
    if (meta?.type === 'close' && typeof meta.created === 'string' && typeof ctx.options.onCreate === 'function') {
      try {
        ctx.options.onCreate(meta.created)
      } catch (error) {
        report(error)
      }
    }
    suggestion.spec.onUpdate(ctx, e)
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
})
