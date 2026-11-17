/**
 * Mention inline atom (`@penline/mention`); React views in `@penline/mention/react`. The plugin name is
 * `mention`.
 *
 * Stable `data-*` attributes (view): `data-penline-mention` on the root `<span>`, `data-selected` when
 * node-selected. Suggestion popup (a separate view root, portalled to `document.body`):
 * `data-penline-mention-suggestion` and `data-open` on the popup, `data-selected` on the highlighted
 * item. HTML output: `<span data-mention data-id="userId">@label</span>` (`options.HTMLAttributes` is
 * merged first; `data-mention` and `data-id` win). The open trigger range is decorated with the
 * class `penline-mention-query`.
 *
 * Parts: mention view `label`; suggestion `popup`, `list`, `item` (`classNames.root` and
 * `classNames.popup` both class the popup). Parts and hooks are @experimental. See
 * docs/plugin-authoring.md.
 */
import { z } from 'zod'
import {
  createId,
  definePlugin,
  defineSuggestion,
  mergeAttrs,
  type AnySuggestionContext,
  type Command,
  type Editor,
  type HTMLAttributes,
  type Suggestion,
  type SuggestionMeta,
  type SuggestionState,
  type Transaction,
} from '@penline/core'

/** A user offered by the suggestion popup. */
export interface User {
  id: string
  label: string
  avatar?: string
}

/** The `data` of a mention node: `label` is a snapshot of the user's name at insertion time. */
export interface MentionData {
  userId: string
  label: string
}

export interface MentionOptions {
  /**
   * Returns the users matching `query` (the text typed after the trigger, possibly empty). Called on
   * every query change; only the response to the latest query is shown. A rejection (or a throw)
   * closes the popup quietly. Without it, typing the trigger opens nothing.
   */
  fetchUsers: (query: string) => Promise<User[]>
  /**
   * The live display name of a user, for views (not used by the logic, nor by HTML export, which
   * writes the `label` snapshot). Called when a view renders: an external store it reads is not
   * subscribed, so a change there shows on the chip's next render only (see `useMention`).
   */
  renderUser: ((user: User) => string) | undefined
  /**
   * The text that opens the suggestion popup. Default `'@'`. Meant to be one character; a longer
   * trigger works loosely: the popup opens only once the whole trigger is typed, the nearest
   * occurrence before the caret decides (so a run of the trigger's characters, e.g. `:::` with
   * `'::'`, opens nothing), and the trigger must not contain whitespace (whitespace ends a query).
   */
  trigger: string
  /** Extra attributes merged into the `<span>`; `data-mention` and `data-id` always win. */
  HTMLAttributes: HTMLAttributes
}

/**
 * The suggestion popup's state (plugin state `mention`, see `SuggestionState`): `items` are the
 * users fetched for `query`; `extras` is always empty. It changes only through trs carrying the meta
 * `mention` (`MentionMeta`); between those, doc changes just map `range` and `dismissed`.
 */
export type MentionState = SuggestionState<User>

/** Meta (key `mention`) of the trs that change `MentionState`. */
export type MentionMeta = SuggestionMeta<User>

export interface MentionStorage {
  /**
   * Recomputes the trigger before the caret and opens, updates or closes the popup accordingly,
   * fetching when the query changed. Called after every committed doc or selection change.
   */
  refresh(): void
  /**
   * The latest user with this id seen in suggestion results (the ones applied to the popup: stale or
   * post-close responses are not), or undefined. Recorded before the `results` tr is dispatched, so a
   * view subscribed to the editor reads the new user on that tr. Kept across closes, per editor.
   */
  user(id: string): User | undefined
}

/** Class of the inline decoration over the open trigger range (`@query`). */
export const MENTION_QUERY_CLASS = 'penline-mention-query'

/** Users seen in applied results, by id (`MentionStorage.user`), per editor. Latest result wins. */
const users = new WeakMap<Editor, Map<string, User>>()

function usersOf(editor: Editor): Map<string, User> {
  let map = users.get(editor)
  if (!map) users.set(editor, (map = new Map()))
  return map
}

const isUser = (u: unknown): u is User =>
  typeof u === 'object' && u !== null && typeof (u as User).id === 'string' && (u as User).id.length > 0

/**
 * Replaces the open trigger range (or the selection) with a mention of `user`, adds a space, closes.
 * With several ranges the popup's trigger is the main caret's: it is replaced at every caret with the
 * same trigger and query (each copy gets its own id), and the other ranges are left alone. Without an
 * open popup the mention goes to every range.
 */
function insertUser(ctx: AnySuggestionContext, tr: Transaction, user: User): boolean {
  if (!isUser(user)) return false
  const data = { userId: user.id, label: typeof user.label === 'string' ? user.label : '' }
  return suggestion.insertNode(ctx, tr, () => ({ id: createId(), type: ctx.name, data: { ...data }, children: [] }))
}

/** The popup: `fetchUsers` feeds it, accepting inserts the user (see `mention`). */
const suggestion: Suggestion<User> = defineSuggestion<User, never, MentionOptions>({
  commands: { accept: 'acceptSuggestion', move: 'moveSuggestion', close: 'closeSuggestion' },
  char: (options) => options.trigger,
  enabled: (ctx) => typeof ctx.options.fetchUsers === 'function',
  isItem: isUser,
  items: (ctx, query) => ctx.options.fetchUsers(query),
  // Recorded before the results tr, so views re-rendering on it read the new users.
  onResults: (ctx, items) => {
    const map = usersOf(ctx.editor)
    for (const u of items) map.set(u.id, u)
  },
  select: (ctx, tr, entry): boolean => entry.type === 'item' && insertUser(ctx, tr, entry.item),
  decorationClass: MENTION_QUERY_CLASS,
})

/**
 * Mention: an inline atom `{ userId, label }` and an `@` suggestion popup (plugin state, see
 * `MentionState`; the popup is `defineSuggestion`'s). Typing the trigger at a line start or after
 * whitespace opens the popup (not in a text-only block such as a code block); while it is open,
 * ArrowUp / ArrowDown / Enter go to the popup while it has items or the current query's results are
 * pending (no-ops then); once the query resolved with no results they are left to the editor (Enter
 * splits the block, which moves the caret out of the trigger and so closes the popup). Esc closes it.
 * A space, the caret leaving the trigger, Esc, a blur or an unmount close it.
 *
 * The trigger is recomputed on every doc and selection change, not only on typing: putting the caret
 * after an existing plain-text `@foo` (at a line start or after whitespace) opens the popup too
 * (like Tiptap), and ↑ ↓ Enter are then captured (as above) until the caret leaves the trigger or Esc dismisses it.
 *
 * Several ranges: the popup, trigger, query and coordinates follow the main caret. Accepting (or
 * `insertMention`) replaces the trigger at every caret that has the same trigger and query; the other
 * ranges are untouched.
 *
 * Trigger detection (`findTrigger` with the editor's registry) reads the same text input rules do:
 * the caret's run in its block, across inline elements such as links. Limitation: a trigger glued to
 * an inline atom without a space does not open the popup.
 *
 * Other suggestion popups (tag `#`, the slash menu `/`): one is open at a time (`defineSuggestion`'s
 * arbitration), and keys go to the open one only.
 *
 * Contract for popup views: clicking an item must not move focus out of the editor (prevent the
 * default of the item's `mousedown`), because a blur closes the popup.
 */
export const mention = definePlugin({
  name: 'mention',
  // Above the code block (150): with the main caret at an open popup and another caret in a code
  // block, both handle `insertParagraph`; the popup must claim it first, whatever the registration
  // order. It claims it only while open (with items, or results pending), so other plugins see every
  // other Enter. (Keydown needs no priority: DOM event handlers run before every keymap.)
  priority: 160,
  node: { kind: 'inline', atom: true },
  data: z.object({ userId: z.string().min(1), label: z.string() }),
  options: {
    fetchUsers: undefined as unknown as MentionOptions['fetchUsers'],
    renderUser: undefined,
    trigger: '@',
    HTMLAttributes: {},
  } as MentionOptions,
  // `commands` and `storage` come before every hook taking `ctx`: TypeScript types those hooks in
  // order, and one typed first would fix the storage type to `undefined`.
  commands: (ctx) => {
    const popup = suggestion.commands(ctx)
    return {
      /** Inserts a mention of `user` (replacing the open trigger, else the selection) plus a space; closes the popup. */
      insertMention:
        (user: User): Command =>
        ({ tr }) =>
          insertUser(ctx, tr, user),
      /** Closes the open popup; its trigger stays closed. */
      closeSuggestion: popup.close,
      /** Moves the highlighted item (wrapping). False when closed or without items. */
      moveSuggestion: popup.move,
      /** Inserts item `index` (default the highlighted one). False when closed or without items. */
      acceptSuggestion: popup.accept,
    }
  },
  storage: (ctx): MentionStorage => ({
    refresh: () => suggestion.refresh(ctx),
    user: (id) => usersOf(ctx.editor).get(id),
  }),
  // State, keys, Enter (`insertParagraph`), refresh on every change, close on blur and unmount, the
  // decoration over the open trigger (`MENTION_QUERY_CLASS`).
  ...suggestion.spec,
  // `span[data-mention]`: core parse rules match tag names only (no selectors), so the attribute is
  // checked here and other spans are left to the other rules.
  parseHTML: [
    {
      tag: 'span',
      getData: (el) =>
        el.hasAttribute('data-mention')
          ? { userId: el.dataset.id ?? '', label: (el.textContent ?? '').replace(/^@/, '') }
          : false,
    },
  ],
  // The label snapshot is exported (never `renderUser`). Data-driven attributes last, so
  // HTMLAttributes cannot override them.
  renderHTML: (node, { options }) => [
    'span',
    mergeAttrs(options.HTMLAttributes, {
      'data-mention': '',
      'data-id': typeof node.data.userId === 'string' ? node.data.userId : '',
    }),
    `@${typeof node.data.label === 'string' ? node.data.label : ''}`,
  ],
  // Where content becomes plain text (text/plain clipboard flavor, a code block): `@label`.
  renderText: (node, { options }) =>
    `${typeof options.trigger === 'string' ? options.trigger : '@'}${typeof node.data.label === 'string' ? node.data.label : ''}`,
})
