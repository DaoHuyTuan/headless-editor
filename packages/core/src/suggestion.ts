import type { Editor } from './editor'
import { isNodeSelection } from './model/editable'
import { getNode, isElement, isText } from './model/node'
import { comparePath, parentPath, pointEquals } from './model/path'
import { mainRange, single } from './model/selection'
import type { DeepReadonly, Doc, ElementNode, Node, Path, Point, Range } from './model/types'
import { transformPoint } from './ops/transform'
import type { Registry } from './plugin/registry'
import type { Command, CommandProps, InputIntent } from './plugin/types'
import { blockAt } from './schema/predicates'
import { blockPathOf } from './schema/validate'
import type { EditorState } from './state'
import type { Fragment } from './transaction/fragment'
import { runAt, toBlockOffset, type Run } from './transaction/text'
import { Transaction } from './transaction/transaction'
import type { Decoration } from './view/decorations'

export interface FindTriggerOptions {
  /** The trigger, e.g. `'@'`. */
  char: string
  /** Whether the query may contain spaces. Default false: a space between trigger and caret means no match. A newline always does. */
  allowSpaces?: boolean
  /**
   * The editor's registry (`editor.registry`). With it, the text searched is the one input rules
   * match against (`textBeforeCaret`): the caret's run in its block, across inline elements such as
   * links. Without it, only the sibling texts of the caret's text node are searched (see `findTrigger`).
   */
  registry?: Registry
}

export interface TriggerMatch {
  /** From the trigger to the caret. */
  range: Range
  /** The text between the trigger and the caret. */
  query: string
}

const isSpace = (ch: string) => /\s/.test(ch)

/**
 * The text before `caret` that input rules and `findTrigger` (with a registry) see: the text of the
 * caret's run (the block's texts, model text only, across inline elements such as links; an inline
 * atom or an unknown inline element ends a run) from its start to the caret. Null when the caret is
 * in no block or no run.
 * @internal
 */
export function textBeforeCaret(tr: Transaction, caret: Point): { run: Run; text: string } | null {
  try {
    const run = runAt(tr, blockPathOf(tr.doc, tr.registry, caret.path), caret)
    return { run, text: run.text.slice(0, toBlockOffset(run, caret)) }
  } catch {
    return null
  }
}

/**
 * Finds `char` before a collapsed caret (the main range; the other ranges are ignored on purpose).
 *
 * The text searched: with `registry`, the caret's run as input rules see it (`textBeforeCaret`): the
 * block's texts across inline elements such as links, up to an inline atom. Without it (kept for
 * callers that have no registry), only the adjacent sibling texts of the caret's text node (any
 * sibling element ends the run, and the start of an inline element's content counts as a line start:
 * pass the registry to avoid that false positive).
 *
 * The trigger must be at the start of a line (the run starts its block's content, or a `\n` precedes
 * it) or right after whitespace. The nearest trigger before the caret decides: when it is not at such
 * a position, null. The range starts in the text holding the trigger. Model text only; the trigger
 * is found in any block (plugins decide where it applies).
 */
export function findTrigger(
  state: EditorState,
  { char, allowSpaces = false, registry }: FindTriggerOptions,
): TriggerMatch | null {
  const sel = state.selection
  if (!char || !sel || isNodeSelection(sel)) return null
  const range = mainRange(sel)
  if (!pointEquals(range.anchor, range.focus)) return null
  const caret = range.focus
  if (caret.path.length < 2) return null
  let siblings: readonly Node[]
  try {
    const parent = getNode(state.doc, parentPath(caret.path)) as { children?: readonly Node[] }
    siblings = parent.children ?? []
  } catch {
    return null
  }
  const index = caret.path[caret.path.length - 1]!
  const node = siblings[index]
  if (!node || !isText(node) || caret.offset > node.text.length) return null

  let parts: { path: Path; text: string }[]
  let runStartsLine: boolean
  if (registry) {
    const found = textBeforeCaret(new Transaction(state, registry), caret)
    if (!found) return null
    parts = []
    for (const [t, path] of found.run.texts) {
      const atCaret = comparePath(path, caret.path) === 0
      parts.push({ path, text: atCaret ? t.text.slice(0, caret.offset) : t.text })
      if (atCaret) break
    }
    runStartsLine = found.run.before === null
  } else {
    let first = index
    while (first > 0 && isText(siblings[first - 1]!)) first--
    const base = parentPath(caret.path)
    parts = []
    for (let i = first; i < index; i++) parts.push({ path: [...base, i], text: (siblings[i] as { text: string }).text })
    parts.push({ path: caret.path, text: node.text.slice(0, caret.offset) })
    runStartsLine = first === 0
  }
  const before = parts.map((p) => p.text).join('')

  for (let i = before.length - char.length; i >= 0; i--) {
    if (before.startsWith(char, i)) {
      const atLineStart = i === 0 ? runStartsLine : isSpace(before[i - 1]!)
      if (!atLineStart) return null
      return { range: { start: pointAt(parts, i), end: caret }, query: before.slice(i + char.length) }
    }
    const ch = before[i + char.length - 1]!
    if (ch === '\n' || (!allowSpaces && isSpace(ch))) return null
  }
  return null
}

/** The point at `offset` in the joined `parts` (the start of the part when on a boundary). */
function pointAt(parts: { path: Path; text: string }[], offset: number): Point {
  let acc = 0
  for (const part of parts) {
    if (offset < acc + part.text.length) return { path: part.path, offset: offset - acc }
    acc += part.text.length
  }
  const last = parts[parts.length - 1]!
  return { path: last.path, offset: last.text.length }
}

// ---------------------------------------------------------------------------------------------
// defineSuggestion: the headless state machine of a suggestion popup (mention, tag, slash menu)
// ---------------------------------------------------------------------------------------------

/** An entry of an open suggestion: one of its items, or one of the extra entries after them. */
export type SuggestionEntry<Item, Extra = never> = { type: 'item'; item: Item } | { type: 'extra'; extra: Extra }

/**
 * The state of a suggestion popup (the plugin state of a plugin built with `defineSuggestion`). It
 * changes only through trs carrying the meta keyed by the plugin name (`SuggestionMeta`); between
 * those, doc changes just map `range` and `dismissed`.
 */
export interface SuggestionState<Item, Extra = never> {
  open: boolean
  /** The text between the trigger and the caret. */
  query: string
  /** From the trigger to the caret while open, else null. */
  range: Range | null
  /** The items for `query` (empty while its response is pending). */
  items: Item[]
  /** The extra entries after the items (`SuggestionConfig.extraEntries`), e.g. a "Create" entry. */
  extras: Extra[]
  /**
   * The highlighted entry: an index into `items` then `extras`, or -1 for none. The first item is
   * highlighted when results arrive; an extra entry never is until the user moves to it.
   */
  index: number
  /** Incremented on every query change; an async response is applied only while it still matches. */
  requestId: number
  /** Whether the async response to the current query is still awaited. False when closed. */
  pending: boolean
  /**
   * The triggers the user closed (Esc, the caret leaving it, a space typed), each keyed by its
   * position (mapped through doc changes), never by its query. A dismissed trigger never reopens; one
   * typed again (a new trigger, or this one deleted and retyped) does. A trigger whose text is gone
   * drops out.
   */
  dismissed: readonly Range[]
}

/**
 * Meta (key: the plugin name) of the trs that change a `SuggestionState`. `open` carries the items
 * when they were computed synchronously. A plugin may add its own fields to a `close` meta (a tag's
 * `created`), read back in its `onUpdate`.
 */
export type SuggestionMeta<Item, Extra = never> =
  | { type: 'open'; range: Range; query: string; items?: Item[]; extras?: Extra[] }
  | { type: 'results'; requestId: number; items: Item[]; extras: Extra[] }
  | { type: 'move'; delta: 1 | -1 }
  | { type: 'close'; dismiss?: boolean }

/**
 * The part of a plugin's `ctx` the suggestion hooks use; every `PluginContext` is one. `getState()`
 * is the plugin's state, a `SuggestionState` (or a superset of it).
 */
export interface SuggestionContext<O = unknown, Item = unknown, Extra = never> {
  editor: Editor
  name: string
  readonly options: O
  getState(): SuggestionState<Item, Extra>
}

/** The structural context the spec members take (any `PluginContext` is assignable to it). */
export interface AnySuggestionContext {
  editor: Editor
  name: string
  readonly options: unknown
  getState(): unknown
  /** The plugin's own bound commands (those of the effective plugin, `extend` overrides included). */
  readonly commands?: unknown
}

/** The names under which the plugin registers `Suggestion.commands(ctx)`'s factories. */
export interface SuggestionCommandNames {
  /** The name of the `accept(index?)` command (e.g. `acceptSuggestion`). */
  accept: string
  /** The name of the `move(delta)` command. */
  move: string
  /** The name of the `close()` command. */
  close: string
}

export interface SuggestionConfig<Item, Extra, O> {
  /**
   * The names the plugin gives `Suggestion.commands(ctx)`'s factories in its `commands`. Keys and views
   * run these commands of the plugin (`ctx.commands[name]`), so a plugin extended with an override of
   * one of them changes what Enter, the arrows, Escape and a click do.
   */
  commands: SuggestionCommandNames
  /**
   * The trigger, read from the plugin's options on every refresh (`(o) => o.trigger`). Anything but
   * a non-empty string opens nothing. Meant to be one character without whitespace (see `findTrigger`).
   */
  char: (options: O) => unknown
  /** Whether the query may contain spaces (`findTrigger`). Default false. */
  allowSpaces?: boolean
  /** Whether the suggestion can open at all (e.g. an items source is configured). Default true. */
  enabled?: (ctx: SuggestionContext<O, Item, Extra>) => boolean
  /**
   * Whether a match may open the popup, in `doc` (the live doc of a tr when accepting at several
   * carets). Default: the nearest block takes the plugin's node inline when the plugin has an inline
   * node (no mention in a code block), else it is not a text-only block.
   */
  allowedAt?: (ctx: SuggestionContext<O, Item, Extra>, match: TriggerMatch, doc: DeepReadonly<Doc>) => boolean
  /**
   * `'caret'` (default): the popup opens whenever the caret is right after a trigger and query (also
   * a click after an existing `@foo`). `'typing'`: opening, or moving to another trigger, needs the
   * trigger just typed (an `insert*` input other than `insertFrom*`: `insertText`, an IME's
   * `insertCompositionText`); the open popup then follows its query.
   */
  openOn?: 'caret' | 'typing'
  /**
   * The items for `query`, called on every query change (and, while it answers synchronously, on
   * every refresh that moves the trigger). An array is applied at once; a promise makes the popup
   * pending until it settles, and only the response to the latest query is applied (`signal` is
   * aborted when the request is superseded, the popup closes or the editor is destroyed). A
   * rejection or a throw closes the popup quietly.
   */
  items: (
    ctx: SuggestionContext<O, Item, Extra>,
    query: string,
    request: { signal: AbortSignal | undefined },
  ) => readonly Item[] | PromiseLike<unknown>
  /** Keeps the valid results (the others are dropped). Default: every array element. */
  isItem?: (value: unknown) => value is Item
  /** The entries offered after the items for `query` and its results (e.g. "Create #query"). */
  extraEntries?: (ctx: SuggestionContext<O, Item, Extra>, query: string, items: readonly Item[]) => readonly Extra[]
  /**
   * Applies `entry` on `tr` (a command's tr: edit it only) and returns whether it did. The popup is
   * closed by the same tr (a `close` meta is added unless `select` set the meta itself). `state` is
   * the popup's state, with `range` the trigger at the main caret. `props` are the accept command's
   * (`props.tr` is `tr`): run other commands on the same tr with `props.commands`, or a `Command`
   * with `command(props)`, so replacing the trigger and the action are one tr. Returning `false`
   * drops the tr, whatever `select` did to it.
   */
  select: (
    ctx: SuggestionContext<O, Item, Extra>,
    tr: Transaction,
    entry: SuggestionEntry<Item, Extra>,
    state: SuggestionState<Item, Extra>,
    props: CommandProps,
  ) => boolean
  /** Called with the applied async results, before the tr showing them is dispatched. */
  onResults?: (ctx: SuggestionContext<O, Item, Extra>, items: readonly Item[]) => void
  /**
   * When Enter (and an `insertParagraph` input) goes to the popup:
   * - `'always'` (default): it accepts the highlighted entry while there are entries, is swallowed while
   *   the results are pending (the block is not split under a list about to appear), and goes to the
   *   editor once the query resolved with no entry (the split moves the caret out, closing the popup);
   * - `'highlighted'`: it accepts only when the results are in, the query is not empty and an entry
   *   is highlighted; otherwise it goes to the editor (so `#42⏎` or `issue #⏎` makes a new line).
   */
  enter?: 'always' | 'highlighted'
  /** Whether Tab accepts the highlighted entry (the first when none is). Default false. */
  tab?: boolean
  /** Whether undo / redo close the popup and dismiss its trigger (never leaving it open nor opening it). */
  closeOnHistory?: boolean
  /** The class of the inline decoration over the open trigger range. */
  decorationClass: string
}

/** Runs a suggestion's commands from outside its plugin (views). Each returns whether it applied. */
export interface SuggestionHandle {
  /** Accepts entry `index` (default the highlighted one, else the first). */
  accept(index?: number): boolean
  /** Moves the highlight (wrapping). */
  move(delta: 1 | -1): boolean
  /** Closes the popup; its trigger stays closed. */
  close(): boolean
}

/** What `defineSuggestion` returns. */
export interface Suggestion<Item, Extra = never> {
  /**
   * Spec members to spread into `definePlugin` (`...s.spec`). To add to one, wrap it:
   * `onUpdate: (ctx, e) => { mine(ctx, e); s.spec.onUpdate(ctx, e) }`.
   */
  readonly spec: {
    state: {
      init: () => SuggestionState<Item, Extra>
      apply: (tr: Transaction, prev: SuggestionState<Item, Extra>, ctx: AnySuggestionContext) => SuggestionState<Item, Extra>
    }
    handleDOMEvents: { keydown: (event: Event, ctx: AnySuggestionContext) => boolean }
    onBeforeInput: (intent: InputIntent, ctx: AnySuggestionContext) => boolean
    onUpdate: (ctx: AnySuggestionContext, e: { tr: Transaction }) => void
    onSelectionUpdate: (ctx: AnySuggestionContext, e: { tr: Transaction }) => void
    onBlur: (ctx: AnySuggestionContext) => void
    onMount: (ctx: AnySuggestionContext) => () => void
    destroy: (ctx: AnySuggestionContext) => void
    decorations: (state: EditorState, ctx: AnySuggestionContext) => Decoration[]
  }
  /**
   * The command factories, for the plugin's `commands` under its own names. Also registers the
   * suggestion for this editor (arbitration, `getSuggestion`): call it from the plugin's `commands`.
   */
  commands(ctx: AnySuggestionContext): {
    /** Moves the highlighted entry (wrapping). False when closed or without entries. */
    move: (delta: 1 | -1) => Command
    /** Closes the open popup; its trigger stays closed. False when closed. */
    close: () => Command
    /** Accepts entry `index` (default the highlighted one, else the first). False when closed or out of range. */
    accept: (index?: number) => Command
  }
  /**
   * Recomputes the trigger before the main caret and opens, updates or closes the popup accordingly
   * (`tr`: the committed tr that triggered it, read by `openOn: 'typing'`). Called after every
   * committed doc or selection change.
   */
  refresh(ctx: AnySuggestionContext, tr?: Transaction | null): void
  /**
   * Replaces the open trigger (or the selection when closed) with the inline node `build()` plus a
   * space, and closes the popup (`close` meta, plus `closeMeta`'s fields). With several ranges and an
   * open popup, the node goes at every caret whose trigger and query are the main caret's
   * (`replaceAtTriggers`; `build` is called once per copy, the space takes the trigger text's marks);
   * the other ranges are untouched. False when nothing was inserted.
   */
  insertNode(ctx: AnySuggestionContext, tr: Transaction, build: () => ElementNode, closeMeta?: Record<string, unknown>): boolean
}

const CLOSED_STATE = { open: false, query: '', range: null, index: 0, pending: false } as const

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

const isDismissed = (dismissed: readonly Range[], start: Point) => dismissed.some((d) => pointEquals(d.start, start))

/** `dismissed` plus `range` (when its trigger is still there and not dismissed already). */
function dismiss(dismissed: readonly Range[], range: Range | null): readonly Range[] {
  return range && !isDismissed(dismissed, range.start) ? [...dismissed, range] : dismissed
}

/** Maps every dismissed trigger through `tr`, dropping the gone ones; the same array when none moved. */
function mapDismissed(dismissed: readonly Range[], tr: Transaction, trigger: string): readonly Range[] {
  if (dismissed.length === 0) return dismissed
  const next: Range[] = []
  for (const d of dismissed) {
    const mapped = triggerAt(tr.doc, mapRange(d, tr), trigger)
    if (mapped && !isDismissed(next, mapped.start)) next.push(mapped)
  }
  return next.length === dismissed.length && next.every((r, i) => rangeEquals(r, dismissed[i]!)) ? dismissed : next
}

/**
 * Whether the nearest block around `path` refuses the inline node `type` (a code block, any text-only
 * block, a textblock whose content leaves it out).
 */
function refusesInline(doc: DeepReadonly<Doc>, registry: Registry, path: readonly number[], type: string): boolean {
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

/** Whether the block holding `path` is text-only (a code block). */
function inTextOnlyBlock(doc: DeepReadonly<Doc>, registry: Registry, path: readonly number[]): boolean {
  try {
    const block = blockAt(doc as Doc, registry, [...path])
    if (!block) return false
    const node = getNode(doc as Doc, block)
    return isElement(node) && registry.isTextOnly(node.type)
  } catch {
    return false
  }
}

function defaultAllowedAt(ctx: AnySuggestionContext, match: TriggerMatch, doc: DeepReadonly<Doc>): boolean {
  const registry = ctx.editor.registry
  const path = match.range.start.path
  if (registry.node(ctx.name)?.kind === 'inline') return !refusesInline(doc, registry, path, ctx.name)
  return !inTextOnlyBlock(doc, registry, path)
}

/** Whether `tr` typed text (an `insert*` input other than `insertFrom*`) leaving an empty query. */
function typedTrigger(tr: Transaction | null, query: string): boolean {
  const type = tr?.meta.inputType
  return (
    tr !== null &&
    tr.meta.origin === 'input' &&
    typeof type === 'string' &&
    type.startsWith('insert') &&
    !type.startsWith('insertFrom') &&
    query === ''
  )
}

const isThenable = (v: unknown): v is PromiseLike<unknown> =>
  (typeof v === 'object' || typeof v === 'function') && v !== null && typeof (v as { then?: unknown }).then === 'function'

/** Per editor and plugin name: what arbitration and `getSuggestion` need. */
interface Registered {
  ctx: AnySuggestionContext
  destroyed: boolean
  /** Aborts the pending request. */
  controller: AbortController | null
  /** The `requestId` the pending request answers. */
  requestId: number
  /** Stops listening to the editor's transactions. */
  unsubscribe: () => void
  /** Whether the last `items` call answered synchronously (then every refresh asks again). */
  sync: boolean
  refresh(tr: Transaction | null): void
  handle: SuggestionHandle
}

const registries = new WeakMap<Editor, Map<string, Registered>>()

function registryOf(editor: Editor): Map<string, Registered> {
  let map = registries.get(editor)
  if (!map) registries.set(editor, (map = new Map()))
  return map
}

const openIn = (editor: Editor, name: string) =>
  (editor.state.pluginStates.get(name) as { open?: unknown } | undefined)?.open === true

/** Whether a suggestion other than `name` is open in `editor`. */
function otherOpen(editor: Editor, name: string): boolean {
  for (const other of registryOf(editor).keys()) if (other !== name && openIn(editor, other)) return true
  return false
}

/**
 * The commands of the suggestion plugin `name` in `editor` (a plugin whose `commands` called
 * `Suggestion.commands`), or undefined. For views (`useSuggestionPopup` in `@penline/react`).
 */
export function getSuggestion(editor: Editor, name: string): SuggestionHandle | undefined {
  return registries.get(editor)?.get(name)?.handle
}

/**
 * Whether a trigger at `start` was dismissed by any suggestion of `editor` (two plugins may share a
 * trigger: closing one with Esc must not let the other open there).
 */
function dismissedByAny(editor: Editor, start: Point): boolean {
  for (const name of registryOf(editor).keys()) {
    const st = editor.state.pluginStates.get(name) as { dismissed?: readonly Range[] } | undefined
    if (st?.dismissed && isDismissed(st.dismissed, start)) return true
  }
  return false
}

/** Per editor, the `plugin.command` names already reported as missing (dev mode reports each once). */
const reportedMissing = new WeakMap<Editor, Set<string>>()

/**
 * Runs the plugin's own bound command `name` (false when the plugin has none by that name). In dev
 * mode a missing one is reported once per editor: a `config.commands` name the plugin did not bind
 * (a typo) would otherwise swallow the keys silently.
 */
function runOwn(ctx: AnySuggestionContext, name: string, ...args: unknown[]): boolean {
  const fn = (ctx.commands as Record<string, unknown> | undefined)?.[name]
  if (typeof fn !== 'function') {
    if (ctx.editor.dev) {
      let seen = reportedMissing.get(ctx.editor)
      if (!seen) reportedMissing.set(ctx.editor, (seen = new Set()))
      const key = `${ctx.name}.${name}`
      if (!seen.has(key)) {
        seen.add(key)
        console.error(
          `@penline/core: suggestion ${ctx.name}: no bound command "${name}" (named in config.commands): register it in the plugin's commands`,
        )
      }
    }
    return false
  }
  return (fn as (...a: unknown[]) => unknown)(...args) === true
}

/**
 * Marks a command's tr as bookkeeping: the meta, outside history. A bound command dispatches its tr
 * only when it has ops, so a no-op `set_selection` is added; history ignores trs without doc ops.
 */
function metaCommand(tr: Transaction, name: string, meta: SuggestionMeta<unknown, unknown>): true {
  tr.meta.addToHistory = false
  tr.setMeta(name, meta)
  tr.apply({ type: 'set_selection', selection: tr.selection, prevSelection: tr.selection })
  return true
}

/** Dispatches a bookkeeping tr: meta only (no ops), outside history. */
function dispatchMeta(editor: Editor, name: string, meta: SuggestionMeta<unknown, unknown>): void {
  const tr = editor.createTransaction()
  tr.meta.origin = 'plugin'
  tr.meta.addToHistory = false
  tr.setMeta(name, meta)
  editor.dispatch(tr)
}

/**
 * Replaces the trigger at every range of `tr` whose text before it is `char` plus `query` (the
 * `findTrigger` match at that caret, which `allowedAt` may refuse) with `build(match, tr)` (null: skip
 * that caret). The other ranges are untouched. Runs through `tr.forEachRange` (one final selection).
 * Returns whether something was inserted (and the tr is not rejected).
 */
export function replaceAtTriggers(
  tr: Transaction,
  options: {
    char: string
    query: string
    allowSpaces?: boolean
    allowedAt?: (match: TriggerMatch, tr: Transaction) => boolean
  },
  build: (match: TriggerMatch, tr: Transaction) => Fragment | null,
): boolean {
  let inserted = false
  tr.forEachRange((range, t) => {
    // A real state (the tr's start state) with the live doc and this range alone: the same
    // `findTrigger` a popup runs at the main caret, asked at this caret.
    const at: EditorState = { ...t.before, doc: t.doc, selection: single(range) }
    const match = findTrigger(at, { char: options.char, allowSpaces: options.allowSpaces, registry: t.registry })
    if (!match || match.query !== options.query || (options.allowedAt && !options.allowedAt(match, t))) return
    const fragment = build(match, t)
    if (!fragment) return
    t.insertFragment(fragment, match.range)
    inserted = true
  })
  return inserted && tr.rejected === null && tr.docChanged
}

/**
 * The headless state machine of a suggestion popup (an `@` mention, a `#` tag, a `/` menu): spec
 * members to spread into `definePlugin`, the commands to name, and helpers. See `SuggestionConfig`
 * for what a plugin decides, `SuggestionState` for the state (the plugin state, under the plugin's
 * name; the meta of its trs uses the same key).
 *
 * Behaviour: the trigger at a line start or after whitespace opens the popup (`openOn`,
 * `allowedAt`). While it is open, ArrowUp / ArrowDown (and Tab with `tab`) go to it while it has
 * entries or its results are pending (no-ops then); Enter follows `enter`; Escape closes it and
 * dismisses its trigger. A space (without `allowSpaces`), the caret leaving the trigger, Escape, a
 * blur or an unmount close it. The popup follows the main caret on purpose (with several ranges the
 * others are ignored, except by `insertNode`).
 *
 * One popup at a time per editor: a suggestion does not open while another one is open (two
 * triggers can both match with `allowSpaces`), and when one closes because its trigger is gone, the
 * others refresh with the same change, whatever the plugin order. Keys go to the open one only.
 *
 * Contract for popup views: clicking an item must not move the focus out of the editor (prevent the
 * default of its `mousedown`), because a blur closes the popup.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function defineSuggestion<Item, Extra = never, O = any>(
  config: SuggestionConfig<Item, Extra, O>,
): Suggestion<Item, Extra> {
  type St = SuggestionState<Item, Extra>
  type Ctx = SuggestionContext<O, Item, Extra>
  const asCtx = (ctx: AnySuggestionContext) => ctx as unknown as Ctx
  const getState = (ctx: AnySuggestionContext) => ctx.getState() as St
  const triggerOf = (ctx: AnySuggestionContext): string | null => {
    const char = config.char(ctx.options as O)
    return typeof char === 'string' && char.length > 0 ? char : null
  }
  const allowed = (ctx: AnySuggestionContext, match: TriggerMatch, doc: DeepReadonly<Doc>) =>
    config.allowedAt ? config.allowedAt(asCtx(ctx), match, doc) : defaultAllowedAt(ctx, match, doc)
  const entryCount = (st: St) => st.items.length + st.extras.length
  const validItems = (list: unknown): Item[] =>
    Array.isArray(list) ? (config.isItem ? list.filter(config.isItem) : (list as Item[])) : []
  const extrasFor = (ctx: AnySuggestionContext, query: string, items: Item[]): Extra[] => [
    ...(config.extraEntries?.(asCtx(ctx), query, items) ?? []),
  ]
  const report = (name: string, error: unknown) => console.error(`@penline/core: suggestion ${name}:`, error)

  function register(ctx: AnySuggestionContext): Registered {
    const map = registryOf(ctx.editor)
    let reg = map.get(ctx.name)
    if (!reg || reg.ctx !== ctx) {
      const names = config.commands
      const created: Registered = {
        ctx,
        destroyed: false,
        controller: null,
        requestId: -1,
        sync: false,
        refresh: (tr) => refresh(ctx, tr),
        // The plugin's own commands, so an `extend` override of one applies to keys and views too.
        handle: {
          accept: (index) => runOwn(ctx, names.accept, ...(index === undefined ? [] : [index])),
          move: (delta) => runOwn(ctx, names.move, delta),
          close: () => runOwn(ctx, names.close),
        },
        unsubscribe: () => {},
      }
      // A committed tr that closed the popup or moved on to another query (Esc, accepting, a blur)
      // aborts the request it no longer waits for.
      created.unsubscribe = ctx.editor.on('transaction', () => {
        if (!created.controller) return
        const st = getState(ctx)
        if (!st.open || st.requestId !== created.requestId) abort(created)
      })
      reg = created
      map.set(ctx.name, reg)
    }
    return reg
  }

  const abort = (reg: Registered) => {
    reg.controller?.abort()
    reg.controller = null
  }

  function apply(tr: Transaction, prev: St, ctx: AnySuggestionContext): St {
    const trigger = triggerOf(ctx) ?? ''
    // Doc changes only move the positions; the popup itself changes through the meta below.
    let state = prev
    if (tr.docChanged) {
      const range = mapRange(prev.range, tr)
      const dismissed = mapDismissed(prev.dismissed, tr, trigger)
      if (!rangeEquals(range, prev.range) || dismissed !== prev.dismissed) state = { ...prev, range, dismissed }
    }
    const meta = tr.meta[ctx.name] as SuggestionMeta<Item, Extra> | undefined
    if (typeof meta !== 'object' || meta === null) return state
    switch (meta.type) {
      case 'open': {
        // The caret went straight from the open trigger to another one: it left the first one
        // (dismissed), and this is a new popup even with the same query.
        const hop = state.open && state.range !== null && !pointEquals(state.range.start, meta.range.start)
        const changed = !state.open || hop || meta.query !== state.query
        const dismissed = hop ? dismiss(state.dismissed, triggerAt(tr.doc, state.range, trigger)) : state.dismissed
        const requestId = changed ? state.requestId + 1 : state.requestId
        const items = meta.items
        if (items !== undefined) {
          // Computed synchronously: the highlight stays while the very same entries are shown.
          const extras = meta.extras ?? []
          const same =
            !hop &&
            state.open &&
            !state.pending &&
            state.items.length === items.length &&
            state.items.every((it, i) => it === items[i]) &&
            state.extras.length === extras.length &&
            state.extras.every((it, i) => it === extras[i])
          return {
            ...state,
            open: true,
            query: meta.query,
            range: meta.range,
            items,
            extras,
            index: same ? state.index : items.length > 0 ? 0 : -1,
            requestId,
            pending: false,
            dismissed,
          }
        }
        return {
          ...state,
          open: true,
          query: meta.query,
          range: meta.range,
          items: changed ? [] : state.items,
          extras: changed ? [] : state.extras,
          index: changed ? 0 : state.index,
          requestId,
          pending: changed ? true : state.pending,
          dismissed,
        }
      }
      case 'results':
        if (!state.open || meta.requestId !== state.requestId) return state
        // The first item is highlighted; an extra entry never is by default (-1 without items).
        return { ...state, items: meta.items, extras: meta.extras, index: meta.items.length > 0 ? 0 : -1, pending: false }
      case 'move': {
        const n = entryCount(state)
        if (!state.open || n === 0) return state
        if (state.index < 0) return { ...state, index: meta.delta > 0 ? 0 : n - 1 }
        return { ...state, index: (((state.index + meta.delta) % n) + n) % n }
      }
      case 'close':
        return {
          ...state,
          ...CLOSED_STATE,
          items: [],
          extras: [],
          dismissed: meta.dismiss ? dismiss(state.dismissed, triggerAt(tr.doc, state.range, trigger)) : state.dismissed,
        }
      default:
        return state
    }
  }

  function accept(ctx: AnySuggestionContext, props: CommandProps, index: number | undefined): boolean {
    const { tr } = props
    const st = getState(ctx)
    if (!st.open) return false
    const i = index ?? (st.index >= 0 ? st.index : 0)
    if (!Number.isInteger(i) || i < 0) return false
    let entry: SuggestionEntry<Item, Extra>
    if (i < st.items.length) entry = { type: 'item', item: st.items[i]! }
    else if (i - st.items.length < st.extras.length) entry = { type: 'extra', extra: st.extras[i - st.items.length]! }
    else return false
    if (!config.select(asCtx(ctx), tr, entry, st, props)) return false
    if (tr.meta[ctx.name] === undefined) tr.setMeta(ctx.name, { type: 'close' } satisfies SuggestionMeta<Item, Extra>)
    return true
  }

  function factories(ctx: AnySuggestionContext) {
    return {
      move:
        (delta: 1 | -1): Command =>
        ({ tr }) => {
          const st = getState(ctx)
          return st.open && entryCount(st) > 0 && metaCommand(tr, ctx.name, { type: 'move', delta: delta < 0 ? -1 : 1 })
        },
      close:
        (): Command =>
        ({ tr }) =>
          getState(ctx).open && metaCommand(tr, ctx.name, { type: 'close', dismiss: true }),
      accept:
        (index?: number): Command =>
        (props) =>
          accept(ctx, props, index),
    }
  }

  /** Closes the popup whose trigger the caret left (dismissing it), then lets the other suggestions take over. */
  function closeLeft(ctx: AnySuggestionContext, reg: Registered, tr: Transaction | null): void {
    abort(reg)
    dispatchMeta(ctx.editor, ctx.name, { type: 'close', dismiss: true })
    for (const [name, other] of registryOf(ctx.editor)) {
      if (name !== ctx.name && !other.destroyed && !openIn(ctx.editor, name)) other.refresh(tr)
    }
  }

  function refresh(ctx: AnySuggestionContext, tr: Transaction | null): void {
    const reg = register(ctx)
    if (reg.destroyed) return
    const editor = ctx.editor
    const state = editor.state
    const st = getState(ctx)
    const char = triggerOf(ctx)
    let match =
      editor.view && char !== null && (config.enabled?.(asCtx(ctx)) ?? true)
        ? findTrigger(state, { char, allowSpaces: config.allowSpaces, registry: editor.registry })
        : null
    if (match && !allowed(ctx, match, state.doc)) match = null
    // Dismissed here, or by another suggestion with the same trigger (Esc on one must not open the other).
    if (match && dismissedByAny(editor, match.range.start)) match = null
    const sameTrigger = st.open && st.range !== null && match !== null && pointEquals(st.range.start, match.range.start)
    // Opening, or moving to another trigger, needs the trigger just typed; the open one just updates.
    if (match && config.openOn === 'typing' && !sameTrigger && !typedTrigger(tr, match.query)) match = null
    // Arbitration: while another popup is open, this one stays closed.
    if (match && !st.open && otherOpen(editor, ctx.name)) match = null

    if (!match) {
      // The caret left the trigger (or a space ended it): this trigger stays closed.
      if (st.open) closeLeft(ctx, reg, tr)
      return
    }
    if (st.open && st.query === match.query && rangeEquals(st.range, match.range)) return
    const { range, query } = match
    const changed = !sameTrigger || st.query !== query
    if (!changed && !reg.sync) {
      // The trigger moved (an edit elsewhere): the same request stands.
      dispatchMeta(editor, ctx.name, { type: 'open', range, query })
      return
    }

    abort(reg)
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    reg.controller = controller
    let result: unknown
    let threw = false
    try {
      result = config.items(asCtx(ctx), query, { signal: controller?.signal })
    } catch (error) {
      threw = true
      result = error
    }
    if (!threw && !isThenable(result)) {
      reg.sync = true
      reg.controller = null
      const items = validItems(result)
      dispatchMeta(editor, ctx.name, { type: 'open', range, query, items, extras: extrasFor(ctx, query, items) })
      return
    }
    reg.sync = false
    // The id the open tr gives this query, so the transaction listener keeps this request alive.
    reg.requestId = st.requestId + 1
    dispatchMeta(editor, ctx.name, { type: 'open', range, query })
    const next = getState(ctx)
    if (!next.open || next.requestId === st.requestId) {
      // The open tr was dropped (a filter): nobody waits for this request.
      if (reg.controller === controller) abort(reg)
      return
    }
    const requestId = next.requestId
    // Applied only while the popup is open and this is still the latest request: a late or
    // out-of-order response never reopens the popup nor shows a stale list.
    const current = () => {
      if (reg.destroyed) return false
      const now = getState(ctx)
      return now.open && now.requestId === requestId
    }
    const settled = () => {
      if (reg.controller === controller) reg.controller = null
    }
    const request = threw ? Promise.reject(result) : Promise.resolve(result as PromiseLike<unknown>)
    void request
      .then(
        (list) => {
          if (!current()) return
          settled()
          const items = validItems(list)
          // Before the dispatch, so views re-rendering on the results tr read what it records.
          config.onResults?.(asCtx(ctx), items)
          dispatchMeta(editor, ctx.name, { type: 'results', requestId, items, extras: extrasFor(ctx, query, items) })
        },
        () => {
          if (!current()) return
          settled()
          dispatchMeta(editor, ctx.name, { type: 'close' })
        },
      )
      .catch((error: unknown) => report(ctx.name, error))
  }

  /** Closes the popup without dismissing its trigger (blur, unmount). */
  function closeQuietly(ctx: AnySuggestionContext): void {
    const reg = register(ctx)
    if (reg.destroyed || !getState(ctx).open) return
    abort(reg)
    dispatchMeta(ctx.editor, ctx.name, { type: 'close' })
  }

  /** Whether Enter goes to the popup under the `'highlighted'` policy. */
  const highlightedAccepts = (st: St) => !st.pending && st.query !== '' && st.index >= 0 && st.index < entryCount(st)

  const spec: Suggestion<Item, Extra>['spec'] = {
    state: {
      init: (): St => ({ ...CLOSED_STATE, items: [], extras: [], requestId: 0, dismissed: [] }),
      apply,
    },
    handleDOMEvents: {
      keydown: (event, ctx) => {
        const e = event as KeyboardEvent
        const st = getState(ctx)
        // Closed, composing (the IME owns Enter) or modified: the editor handles the key.
        if (!st.open || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
        const reg = register(ctx)
        const hasEntries = entryCount(st) > 0
        if (e.key === 'Escape') {
          reg.handle.close()
        } else if (e.key === 'Enter') {
          if (config.enter === 'highlighted') {
            if (!highlightedAccepts(st)) return false
            reg.handle.accept()
          } else if (hasEntries) reg.handle.accept()
          // Pending: swallowed, so the block is not split under a list about to appear. Resolved with
          // no entry: the editor's (the split moves the caret out of the trigger, closing the popup).
          else if (!st.pending) return false
        } else if (!hasEntries && !st.pending) {
          return false
        } else if (e.key === 'ArrowDown') {
          if (hasEntries) reg.handle.move(1)
        } else if (e.key === 'ArrowUp') {
          if (hasEntries) reg.handle.move(-1)
        } else if (e.key === 'Tab' && config.tab) {
          if (hasEntries) reg.handle.accept()
        } else return false
        e.preventDefault()
        return true
      },
    },
    // Keyboards that send no usable keydown (e.g. Android): the same Enter policy as the keydown.
    onBeforeInput: (intent, ctx) => {
      if (intent.inputType !== 'insertParagraph') return false
      const st = getState(ctx)
      if (!st.open) return false
      if (config.enter === 'highlighted' ? highlightedAccepts(st) : entryCount(st) > 0) {
        register(ctx).handle.accept()
        return true
      }
      return config.enter !== 'highlighted' && st.pending
    },
    onUpdate: (ctx, { tr }) => {
      if (config.closeOnHistory && tr.meta.origin === 'history') {
        // Undo / redo close the popup (and dismiss its trigger): they never leave it open, nor open it.
        const reg = register(ctx)
        if (!reg.destroyed && getState(ctx).open) {
          abort(reg)
          dispatchMeta(ctx.editor, ctx.name, { type: 'close', dismiss: true })
        }
        return
      }
      refresh(ctx, tr)
    },
    onSelectionUpdate: (ctx, { tr }) => {
      if (config.closeOnHistory && tr.meta.origin === 'history') return
      refresh(ctx, tr)
    },
    // Focus leaving the editor closes the popup (without dismissing the trigger).
    onBlur: (ctx) => closeQuietly(ctx),
    // Unmounting fires no blur: the popup is closed when the view goes away as well.
    onMount: (ctx) => () => closeQuietly(ctx),
    destroy: (ctx) => {
      const reg = register(ctx)
      reg.destroyed = true
      abort(reg)
      reg.unsubscribe()
    },
    decorations: (state, ctx) => {
      const st = state.pluginStates.get(ctx.name) as St | undefined
      if (!st?.open || !st.range) return []
      return [{ type: 'inline', from: st.range.start, to: st.range.end, attrs: { class: config.decorationClass } }]
    },
  }

  return {
    spec,
    commands: (ctx) => factories(register(ctx).ctx),
    refresh: (ctx, tr = null) => refresh(ctx, tr),
    insertNode(ctx, tr, build, closeMeta) {
      const st = getState(ctx)
      const close = { ...closeMeta, type: 'close' }
      const char = triggerOf(ctx)
      if (st.open && st.range && char !== null && tr.selection && tr.selection.ranges.length > 1) {
        const ok = replaceAtTriggers(
          tr,
          { char, query: st.query, allowSpaces: config.allowSpaces, allowedAt: (m, t) => allowed(ctx, m, t.doc) },
          (match, t) => {
            // The space takes the trigger text's marks, as the single-range path's insertText takes the caret's.
            const lead = getNode(t.doc, match.range.start.path)
            const marks = isText(lead) ? lead.marks.map((m) => ({ ...m, data: JSON.parse(JSON.stringify(m.data)) })) : []
            return [build(), { text: ' ', marks }]
          },
        )
        if (!ok) return false
        tr.setMeta(ctx.name, close)
        return true
      }
      if (st.open && st.range) tr.setSelection(single({ anchor: st.range.start, focus: st.range.end }))
      tr.insertInlineNode(build())
      // Not inserted (a block refusing it, no selection) or invalid data: nothing to do.
      if (tr.rejected !== null || !tr.docChanged) return false
      tr.insertText(' ')
      tr.setMeta(ctx.name, close)
      return tr.rejected === null
    },
  }
}
