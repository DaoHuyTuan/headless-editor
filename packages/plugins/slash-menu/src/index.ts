/**
 * Slash commands (`@penline/slash-menu`): a behaviour-only plugin (no node) that opens a command menu
 * when `/` is typed; React popup in `@penline/slash-menu/react`. The plugin name is `slashMenu`.
 *
 * The open trigger range is decorated with the class `penline-slash-query`. Popup attributes and
 * parts: see `SlashMenu` in `@penline/slash-menu/react`.
 */
import {
  definePlugin,
  defineSuggestion,
  mainRange,
  single,
  type AnyPlugin,
  type AnySuggestionContext,
  type Command,
  type CommandProps,
  type Editor,
  type Point,
  type Range,
  type Suggestion,
  type SuggestionMeta,
  type SuggestionState,
} from '@penline/core'

type AnyEditor = Editor<readonly AnyPlugin[]>

/** One entry of the menu. */
export interface SlashItem {
  /** Unique among the items (React key, option id). */
  id: string
  /** Shown, and matched against the query. */
  title: string
  description?: string
  /** Extra words the query matches (e.g. `['ul']` for a bulleted list). */
  keywords?: readonly string[]
  /** Items of one group are shown together under this label, groups in first-appearance order. */
  group?: string
  /** A short text or glyph shown before the title (the default popup renders it as text). */
  icon?: string
  /**
   * The item's action as a `Command`, run on the tr that deletes the `/query` text (the preferred
   * form; it wins over `run`). When it runs, the selection of `tr` is the caret where the text was
   * (`range`, collapsed, in `tr.doc`; a single range, see `slashMenu`). Compose bound commands with
   * `props.commands`, e.g. `command: () => ({ commands }) => commands.setBlockType('heading', { level: 2 })`.
   *
   * The deletion and the action are one tr and one undo step. When the command returns `false`,
   * throws (reported) or leaves `tr.rejected` set, or a `filterTransaction` vetoes the tr, nothing is
   * dispatched: the `/query` text stays and the menu stays open (`selectSlashItem` returns `false`).
   * `editor.can().selectSlashItem(i)` runs the command too, without dispatching.
   *
   * Edit `tr` only, directly or through `props.commands`: never call `editor.commands` or
   * `editor.dispatch` from it (that dispatches a separate tr, which `can()` would really apply and a
   * real run would leave half applied).
   */
  command?: (range: Range) => Command
  /**
   * Runs the item imperatively (when it has no `command`; an item needs one of the two). The
   * `/query` text is already deleted (its own committed tr) and the selection is the caret where it
   * was (`range`, collapsed, in the current doc; a single range, see `slashMenu`). `run` is called
   * inside `editor.joinHistory`, so every tr dispatched synchronously from here joins the undo step
   * of that deletion: one undo restores the text and whatever the item changed. Work done later
   * (after a file picker, a fetch) is its own step.
   *
   * Return `false` when the item could not apply. The `/query` text is restored (through `undo` when
   * history is on, so a redo deletes it again: use `command` to avoid that) when the item returned
   * `false`, threw (reported) or returned nothing, and only while the doc is still the one the
   * deletion left: an item that changed the doc keeps its changes, and the deletion, whatever it
   * returns. Return `true` to keep the deletion although nothing changed yet (an item that works
   * asynchronously).
   */
  run?: (editor: AnyEditor, range: Range) => boolean | void
}

/** The items: a fixed list, or a function called on every query change (its result is filtered too). */
export type SlashItems = readonly SlashItem[] | ((ctx: { editor: AnyEditor; query: string }) => readonly SlashItem[])

export interface SlashMenuOptions {
  /** Default `({ editor }) => defaultSlashItems(editor)`. */
  items: SlashItems
  /**
   * Picks the items matching `query` (the text typed after the trigger, possibly empty), in the order
   * to show (they are then grouped). Default `filterSlashItems`. Pass `(items) => items` when an items
   * function filters on its own.
   */
  filter: (items: readonly SlashItem[], query: string) => readonly SlashItem[]
  /**
   * The text that opens the menu. Default `'/'`. Like mention's `trigger`: meant to be one character,
   * typed at a line start or after whitespace, and it must not contain whitespace.
   */
  trigger: string
}


/**
 * The menu's state (plugin state `slashMenu`, see `SuggestionState`): `items` are the matching
 * items, grouped (see `SlashItem.group`), empty when nothing matches; they are computed
 * synchronously, so `pending` is always false and `extras` empty. It changes only through trs
 * carrying the meta `slashMenu` (`SlashMenuMeta`); between those, doc changes just map `range` and
 * `dismissed`.
 */
export interface SlashMenuState extends SuggestionState<SlashItem> {}

/**
 * Meta (key `slashMenu`) of the trs that change `SlashMenuState`. For an imperative item (`run`, no
 * `command`), the tr deleting the trigger text closes the menu with `run`: `item` runs once that tr
 * is committed (`text` is the deleted text). A `command` item closes it with a plain `close`.
 */
export type SlashMenuMeta =
  | Exclude<SuggestionMeta<SlashItem>, { type: 'close' }>
  | { type: 'close'; dismiss?: boolean; run?: { item: SlashItem; text: string } }

export interface SlashMenuStorage {
  /**
   * Recomputes the trigger before the caret and updates or closes the open menu (it never opens it:
   * only typing the trigger does). Called after every committed change.
   */
  refresh(): void
}

/** Class of the inline decoration over the open trigger range (`/query`). */
export const SLASH_QUERY_CLASS = 'penline-slash-query'

const NAME = 'slashMenu'

type Ctx = AnySuggestionContext & { readonly options: SlashMenuOptions }

const runtimes = new WeakMap<Editor, { destroyed: boolean }>()

function runtimeOf(editor: Editor): { destroyed: boolean } {
  let rt = runtimes.get(editor)
  if (!rt) runtimes.set(editor, (rt = { destroyed: false }))
  return rt
}

function report(error: unknown): void {
  console.error('@penline/slash-menu:', error)
}

const lower = (s: string) => s.toLocaleLowerCase()

/**
 * The items whose title or one of whose keywords contains `query` (case-insensitive), in input order.
 * An empty query keeps every item.
 */
export function filterSlashItems(items: readonly SlashItem[], query: string): SlashItem[] {
  const q = lower(query.trim())
  if (q === '') return [...items]
  return items.filter((item) => lower(item.title).includes(q) || (item.keywords ?? []).some((k) => lower(k).includes(q)))
}

const isItem = (u: unknown): u is SlashItem =>
  typeof u === 'object' &&
  u !== null &&
  typeof (u as SlashItem).id === 'string' &&
  (u as SlashItem).id.length > 0 &&
  typeof (u as SlashItem).title === 'string' &&
  (typeof (u as SlashItem).command === 'function' || typeof (u as SlashItem).run === 'function')

/** `items` with every group's items together, groups (and ungrouped items) in first-appearance order. */
function grouped(items: readonly SlashItem[]): SlashItem[] {
  const order = new Map<string | undefined, SlashItem[]>()
  for (const item of items) {
    const key = typeof item.group === 'string' ? item.group : undefined
    const list = order.get(key)
    if (list) list.push(item)
    else order.set(key, [item])
  }
  return [...order.values()].flat()
}

/** The items for `query`: the option's list (or function result), valid ones only, filtered, grouped. */
function itemsFor(ctx: Ctx, query: string): SlashItem[] {
  try {
    const source = ctx.options.items
    const all = typeof source === 'function' ? source({ editor: ctx.editor as AnyEditor, query }) : source
    const valid = Array.isArray(all) ? all.filter(isItem) : []
    const filter = typeof ctx.options.filter === 'function' ? ctx.options.filter : filterSlashItems
    const picked = filter(valid, query)
    return grouped(Array.isArray(picked) ? picked.filter(isItem) : [])
  } catch (error) {
    report(error)
    return []
  }
}

/**
 * Deletes the open trigger text (the selection becomes that one caret), then:
 * - an item with a `command` runs it on this same tr (`props`): the deletion and the action are one
 *   tr, dispatched only when the command applied (false, a throw (reported) or `tr.rejected` drop it);
 * - an item with only `run` closes the menu with `run`, so the item runs once the tr is committed
 *   (`onUpdate`). The tr records normally: it is the undo step the item joins.
 */
function selectItem(ctx: Ctx, props: CommandProps, item: SlashItem, st: SlashMenuState): boolean {
  const { tr } = props
  if (!st.range) return false
  tr.setSelection(single({ anchor: st.range.start, focus: st.range.end }))
  tr.deleteRange()
  if (tr.rejected !== null || !tr.docChanged) return false
  if (typeof item.command === 'function') {
    const sel = tr.selection
    if (!sel) return false
    const caret = mainRange(sel).focus
    try {
      // `state` as the tr has it now (after the deletion), as a chain step would see it.
      const state = { ...props.state, doc: tr.doc, selection: tr.selection, storedMarks: tr.storedMarks }
      if (item.command({ start: caret, end: caret })({ ...props, state }) !== true) return false
    } catch (error) {
      report(error)
      return false
    }
    return tr.rejected === null
  }
  tr.setMeta(NAME, { type: 'close', run: { item, text: `${ctx.options.trigger}${st.query}` } } satisfies SlashMenuMeta)
  return true
}

/**
 * Puts the deleted trigger text back: through `undo` when history is on (the deletion is the step on
 * top, since the item changed nothing), else by inserting `text` at `caret` (where the deletion left
 * it) outside history.
 */
function restoreTrigger(editor: Editor, text: string, caret: Point): void {
  const undo = (editor.commands as unknown as LooseCommands).undo
  if (typeof undo === 'function' && undo()) return
  const tr = editor.createTransaction()
  tr.meta.origin = 'plugin'
  tr.meta.addToHistory = false
  // At the caret the deletion left (the doc is still that one), whatever the item did to the selection.
  tr.setSelection(single({ anchor: caret, focus: caret }))
  tr.insertText(text)
  if (tr.rejected === null && tr.docChanged) editor.dispatch(tr)
}

/**
 * Runs an imperative `item` (`run`) at the caret the deletion left, inside `editor.joinHistory`.
 * When it could not apply (it returned `false`, threw,
 * or returned nothing and changed nothing) and the doc is still the one the deletion left, the
 * trigger text is restored.
 */
function runItem(editor: Editor, item: SlashItem, text: string): void {
  const sel = editor.state.selection
  if (!sel) return
  const caret = mainRange(sel).focus
  const after = editor.state.doc
  let result: boolean | void = false
  try {
    // Every tr the item dispatches synchronously joins the deletion step (on top of the stack).
    result = editor.joinHistory(() => item.run?.(editor as AnyEditor, { start: caret, end: caret }))
  } catch (error) {
    report(error)
  }
  if (result !== true && editor.state.doc === after && !runtimeOf(editor).destroyed) restoreTrigger(editor, text, caret)
}

/**
 * The menu (`defineSuggestion`): opened by a typed trigger only, sync items, Enter and Tab run the
 * highlighted item, undo / redo close it.
 */
const suggestion: Suggestion<SlashItem> = defineSuggestion<SlashItem, never, SlashMenuOptions>({
  commands: { accept: 'selectSlashItem', move: 'moveSlashSelection', close: 'closeSlashMenu' },
  char: (options) => options.trigger,
  openOn: 'typing',
  items: (ctx, query) => itemsFor(ctx, query),
  select: (ctx, _tr, entry, st, props): boolean => entry.type === 'item' && selectItem(ctx, props, entry.item, st),
  tab: true,
  closeOnHistory: true,
  decorationClass: SLASH_QUERY_CLASS,
})

/**
 * Slash menu: typing the trigger (default `/`) at the start of any line (an empty textblock, or the
 * start of one, in any container) or after whitespace opens a command menu (plugin state, see
 * `SlashMenuState`; the menu is `defineSuggestion`'s); `/` in the middle of a word does not, nor does
 * any trigger in a text-only block such as a code block, nor without a mounted view. Only typing the
 * trigger opens it (typed text or an IME commit: `insertText`, `insertCompositionText`): putting the
 * caret after an existing `/t` (a click, undo / redo, a paste) does not. The query (the text typed
 * after the trigger, no spaces) filters the items (`filter`).
 *
 * Keys while open: ArrowDown / ArrowUp move the highlight (wrapping), Enter and Tab run the
 * highlighted item, Escape closes the menu and keeps the text (that trigger stays closed). With no
 * matching item only Escape is captured. A space, deleting the trigger, the caret leaving it, undo /
 * redo, a blur or an unmount close it too; it then stays closed until a trigger is typed again.
 *
 * Running an item deletes the `/query` text and applies the item as one undo step. A `command` item
 * runs on the deleting tr itself: one tr, and when it does not apply nothing is dispatched (the text
 * and the menu stay; see `SlashItem.command`). An imperative item (`run`) runs once the deletion is
 * committed, inside `editor.joinHistory`, and gets the text back when it could not apply (see
 * `SlashItem.run`).
 *
 * Several ranges: acts on the main range on purpose. The menu follows the main caret, and running an
 * item first collapses the selection to that caret, so the item applies there alone.
 *
 * Other suggestion popups (mention `@`, tag `#`): one is open at a time (`defineSuggestion`'s
 * arbitration), and each plugin only claims keys while its own is.
 *
 * Contract for popup views: clicking an item must not move the focus out of the editor (prevent the
 * default of the item's `mousedown`), because a blur closes the menu.
 */
export const slashMenu = definePlugin({
  name: NAME,
  // As mention: the menu claims Enter (`insertParagraph`) before block plugins, only while open.
  priority: 160,
  options: {
    items: ({ editor }) => defaultSlashItems(editor),
    filter: filterSlashItems,
    trigger: '/',
  } as SlashMenuOptions,
  // `commands` and `storage` come before every hook taking `ctx`: TypeScript types those hooks in order.
  commands: (ctx) => {
    const menu = suggestion.commands(ctx)
    return {
      /**
       * Deletes the `/query` text and runs item `index` (default the highlighted one), as one undo step.
       * False when closed or out of range, or when the item's `command` does not apply (nothing is
       * dispatched then). `can()` runs a `command` item's command without dispatching, and never
       * calls a `run`.
       */
      selectSlashItem: menu.accept,
      /** Moves the highlighted item (wrapping). False when closed or without items. */
      moveSlashSelection: menu.move,
      /** Closes the open menu; its trigger stays closed and its text stays. */
      closeSlashMenu: menu.close,
    }
  },
  storage: (ctx): SlashMenuStorage => ({ refresh: () => suggestion.refresh(ctx) }),
  // State, keys, Enter (`insertParagraph`), refresh, close on history, blur and unmount, the
  // decoration over the open trigger (`SLASH_QUERY_CLASS`).
  ...suggestion.spec,
  onUpdate: (ctx, e) => {
    const meta = e.tr.meta[NAME] as SlashMenuMeta | undefined
    if (meta?.type === 'close' && meta.run && !runtimeOf(ctx.editor).destroyed) runItem(ctx.editor, meta.run.item, meta.run.text)
    suggestion.spec.onUpdate(ctx, e)
  },
  destroy: (ctx) => {
    runtimeOf(ctx.editor).destroyed = true
    suggestion.spec.destroy(ctx)
  },
})

// ---------------------------------------------------------------------------------------------
// Default items
// ---------------------------------------------------------------------------------------------

type LooseCommands = Record<string, ((...args: unknown[]) => boolean) | undefined>

const commandsOf = (editor: AnyEditor) => editor.commands as unknown as LooseCommands

/**
 * An item running the bound command `name(...args)` on the menu tr (`props.commands`), so the
 * `/query` deletion and the command are one tr: when the command does not apply, nothing changes.
 */
function commandItem(name: string, args: unknown[], item: Omit<SlashItem, 'run' | 'command'>): SlashItem {
  return { ...item, command: () => ({ commands }) => commands[name]?.(...args) === true }
}

/** Opens a file picker for images and hands the files to the image plugin's `upload` (its own undo steps). */
function pickImages(editor: AnyEditor): void {
  if (typeof document === 'undefined') return
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.multiple = true
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])]
    if (files.length === 0) return
    try {
      ;(editor.storage as Record<string, { upload?: (files: File[]) => void } | undefined>).image?.upload?.(files)
    } catch (error) {
      report(error)
    }
  })
  input.click()
}

const BASIC = 'Basic blocks'
const LISTS = 'Lists'
const INSERT = 'Insert'

/** A built-in item: its command, the command's arguments, and the node type that makes it redundant when active. */
interface DefaultItem {
  command: string
  args?: unknown[]
  /** Hidden when `editor.isActive(active)` (the selection is in one already: "turn into" semantics). */
  active?: string
  item: Omit<SlashItem, 'run' | 'command'>
}

const DEFAULT_ITEMS = (defaultBlock: string): DefaultItem[] => [
  {
    command: 'setBlockType',
    args: [defaultBlock],
    item: { id: 'paragraph', title: 'Text', description: 'Plain text', keywords: ['paragraph', 'p'], group: BASIC, icon: 'T' },
  },
  {
    command: 'toggleBlockquote',
    active: 'blockquote',
    item: { id: 'blockquote', title: 'Quote', description: 'A block quote', keywords: ['blockquote'], group: BASIC, icon: '”' },
  },
  {
    command: 'setCodeBlock',
    item: { id: 'codeBlock', title: 'Code block', description: 'A code snippet', keywords: ['code', 'pre'], group: BASIC, icon: '</>' },
  },
  {
    command: 'insertToggle',
    item: { id: 'toggle', title: 'Toggle', description: 'A collapsible block', keywords: ['details', 'collapse'], group: BASIC, icon: '▸' },
  },
  {
    command: 'insertDivider',
    item: { id: 'divider', title: 'Divider', description: 'A horizontal rule', keywords: ['hr', 'rule', 'separator'], group: BASIC, icon: '—' },
  },
  {
    command: 'toggleBulletList',
    active: 'bulletList',
    item: { id: 'bulletList', title: 'Bulleted list', description: 'A simple list', keywords: ['ul', 'bullet'], group: LISTS, icon: '•' },
  },
  {
    command: 'toggleOrderedList',
    active: 'orderedList',
    item: { id: 'orderedList', title: 'Numbered list', description: 'A numbered list', keywords: ['ol', 'ordered'], group: LISTS, icon: '1.' },
  },
  {
    command: 'toggleTaskList',
    active: 'taskList',
    item: { id: 'taskList', title: 'To-do list', description: 'A list with checkboxes', keywords: ['task', 'todo', 'checkbox'], group: LISTS, icon: '☐' },
  },
  {
    command: 'insertTable',
    args: [{ rows: 3, cols: 3, withHeaderRow: true }],
    item: { id: 'table', title: 'Table', description: 'A 3×3 table with a header row', keywords: ['grid'], group: INSERT, icon: '▦' },
  },
  {
    command: 'insertButton',
    item: { id: 'button', title: 'Button', description: 'A button', keywords: ['link', 'cta'], group: INSERT, icon: '▭' },
  },
]

/**
 * The built-in items for `editor` at its current selection (commands are looked up by name, so this
 * package imports none of the plugins): Text (`setBlockType` to the default block), Quote
 * (`toggleBlockquote`), Code block (`setCodeBlock`), Toggle (`insertToggle`), Divider
 * (`insertDivider`), Bulleted / Numbered / To-do list (`toggleBulletList` / `toggleOrderedList` /
 * `toggleTaskList`), Table (`insertTable`, 3×3 with a header row), Image (when the `image` plugin has
 * an `upload` option: a file picker) and Button (`insertButton`).
 *
 * Each item but Image is a `command` item: its command runs on the tr deleting the `/query` text, so
 * when it does not apply after all, nothing is dispatched and the text stays. Image is imperative
 * (`run`): it keeps the deletion and uploads later, in steps of its own.
 *
 * An item is listed only when its command exists and `editor.can()` runs it here (e.g. no Quote in a
 * list item's first paragraph, no block items in a toggle summary), and, for Quote and the lists, when
 * the selection is not in one already (`editor.isActive`). Call it again for a fresh list (the default
 * `items` option calls it on every query, while the `/query` text is still in the doc).
 */
export function defaultSlashItems(editor: AnyEditor): SlashItem[] {
  const commands = commandsOf(editor)
  const can = (name: string, args: unknown[]) => {
    try {
      return typeof commands[name] === 'function' && (editor.can() as unknown as LooseCommands)[name]?.(...args) === true
    } catch {
      return false
    }
  }
  const items: SlashItem[] = []
  for (const spec of DEFAULT_ITEMS(editor.registry.defaultBlock)) {
    const args = spec.args ?? []
    if (spec.active !== undefined && editor.isActive(spec.active)) continue
    if (!can(spec.command, args)) continue
    items.push(commandItem(spec.command, args, spec.item))
  }
  const imageStorage = (editor.storage as Record<string, { upload?: unknown } | undefined>).image
  let imageOptions: { upload?: unknown } | undefined
  try {
    imageOptions = editor.registry.plugins.some((p) => p.name === 'image') ? editor.getPluginOptions<{ upload?: unknown }>('image') : undefined
  } catch {
    imageOptions = undefined
  }
  if (typeof imageStorage?.upload === 'function' && typeof imageOptions?.upload === 'function') {
    const image: SlashItem = {
      id: 'image',
      title: 'Image',
      description: 'Upload an image',
      keywords: ['picture', 'photo', 'img'],
      group: INSERT,
      icon: '▣',
      // The upload comes later (its own undo step): keep the deletion.
      run: (ed) => {
        pickImages(ed)
        return true
      },
    }
    // Before Button, after Table: the Insert group order.
    const button = items.findIndex((i) => i.id === 'button')
    if (button === -1) items.push(image)
    else items.splice(button, 0, image)
  }
  return items
}
