import { createContext, useContext, type ComponentType, type MouseEvent, type ReactNode } from 'react'
import type { AnyPlugin, Editor, NodeViewPropsOf } from '@penline/core'
import {
  dataAttrs,
  resolveParts,
  SuggestionPopupParts as Parts,
  useEditorState,
  useSuggestionPopup as useSuggestionOf,
  useSuggestionPopupContext as useContextOf,
  type SuggestionPopupApi as GenericApi,
  type ViewCustomization,
} from '@penline/react'
import { mention, type User } from './index'

type AnyEditor = Editor<readonly AnyPlugin[]>
/** The mention commands, reached on an editor typed with any plugin list (the plugin name is `mention`). */
type MentionEditor = Editor<readonly [typeof mention]>

/** Same own keys with `Object.is`-equal values: a re-fetched, unchanged user. */
function sameUser(a: User | undefined, b: User | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k as keyof User], b[k as keyof User]))
}

// ---------------------------------------------------------------------------------------------
// Mention view
// ---------------------------------------------------------------------------------------------

/** @experimental Level 4 customization API; may change after M3 without a deprecation cycle. */
export interface MentionInfo {
  /** The display name: `renderUser` of the known user (or of the snapshot), else the user's label, else `data.label`. */
  label: string
  /** The user from the suggestion results cache, when one was seen for this `userId`. */
  user: User | undefined
}

/**
 * The live display data of a mention node view. Subscribes only to its own user among the users seen
 * in suggestion results (`MentionStorage.user`): a user returned renamed by `fetchUsers` updates every
 * view of that user, and other popup changes (opening, typing a query, other users' results, the
 * highlighted item) do not re-render it. A result carrying an equal user (same own keys and values)
 * keeps the previous `user` object and does not re-render either. `renderUser` is called on render
 * only: an external store it reads is not subscribed.
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useMention(props: NodeViewPropsOf<typeof mention>): MentionInfo {
  const { userId, label: snapshot } = props.node.data
  const storage = props.storage
  const user = useEditorState(props.editor, () => storage?.user(userId), sameUser)
  const renderUser = props.options.renderUser
  let label = user?.label ?? snapshot
  if (typeof renderUser === 'function') {
    const rendered = renderUser(user ?? { id: userId, label: snapshot })
    if (typeof rendered === 'string') label = rendered
  }
  return { label, user }
}

const MentionContext = createContext<MentionInfo | null>(null)

/**
 * The `MentionInfo` provided by `Mention.Root`, for replacement parts.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export function useMentionContext(): MentionInfo {
  const value = useContext(MentionContext)
  if (!value) throw new Error('@penline/mention: Mention parts must be rendered inside <Mention.Root>')
  return value
}

/** @experimental */
export interface MentionRootProps {
  value: MentionInfo
  selected?: boolean
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface MentionLabelProps {
  className?: string
}

/**
 * The parts of the mention view. `Root` is `<span data-penline-mention data-selected?>` and provides
 * the `MentionInfo` to the other parts; `Label` shows `@label`.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const Mention = {
  Root({ value, selected, className, children }: MentionRootProps) {
    return (
      <MentionContext.Provider value={value}>
        <span data-penline-mention="" {...dataAttrs({ selected })} className={className}>
          {children}
        </span>
      </MentionContext.Provider>
    )
  },
  Label({ className }: MentionLabelProps) {
    return <span className={className}>@{useMentionContext().label}</span>
  },
}

type MentionParts = { label: ComponentType<MentionLabelProps> }

export type MentionViewProps = NodeViewPropsOf<typeof mention> & ViewCustomization<MentionParts>

/**
 * Default React node view of the mention plugin. Stable attributes: `data-penline-mention` on the root,
 * `data-selected` when node-selected. `parts` / `classNames` keys: `root`, `label`.
 */
export function MentionView({ parts, classNames, ...props }: MentionViewProps) {
  const info = useMention(props)
  const P = resolveParts<MentionParts>({ label: Mention.Label }, parts)
  return (
    <Mention.Root value={info} selected={props.selected} className={classNames?.root}>
      {P.label && <P.label className={classNames?.label} />}
    </Mention.Root>
  )
}

// ---------------------------------------------------------------------------------------------
// Suggestion popup
// ---------------------------------------------------------------------------------------------

/** @experimental Level 4 customization API; may change after M3 without a deprecation cycle. */
export interface SuggestionApi {
  open: boolean
  items: readonly User[]
  index: number
  /** Viewport coords of the trigger (`editor.coordsAt(range.start)`); null while closed or unmounted. */
  coords: { left: number; top: number; bottom: number } | null
  /** Inserts the mention of `items[i]` (no-op for an out-of-range index). */
  select(i: number): void
  /** Closes the popup; its trigger stays closed. */
  close(): void
  listProps: { role: 'listbox'; id: string }
  itemProps(i: number): {
    role: 'option'
    id: string
    'aria-selected': boolean
    'data-selected'?: ''
    onMouseDown(e: MouseEvent): void
  }
}

/**
 * The suggestion popup's behaviour for an editor that has the mention plugin: `useSuggestionPopup`
 * of `@penline/react` for the `mention` plugin (the full `SuggestionPopupApi`, typed here as the
 * mention API). Re-renders on mention plugin state changes, and while open on any scroll or window
 * resize, so `coords` follow the trigger. While open, the editor root gets `aria-haspopup`,
 * `aria-autocomplete`, `aria-controls` (the list) and `aria-activedescendant` (the highlighted
 * option). Item `mousedown` runs `insertMention` and prevents its default, so the editor keeps the
 * focus (a blur would close the popup); `close` runs `closeSuggestion`.
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useSuggestion(editor: AnyEditor): SuggestionApi {
  const commands = (editor as unknown as MentionEditor).commands
  return useSuggestionOf(editor, mention, {
    onSelect: (entry) => {
      if (entry.type === 'item') commands.insertMention(entry.item)
    },
  })
}

/**
 * The `SuggestionApi` provided by `Suggestion.Popup`, for replacement parts.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export function useSuggestionContext(): SuggestionApi {
  return useContextOf<SuggestionApi & GenericApi<User>>(
    '@penline/mention: Suggestion parts must be rendered inside <Suggestion.Popup>',
  )
}

/** @experimental */
export interface SuggestionPartProps {
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface SuggestionItemProps extends SuggestionPartProps {
  index: number
}

/**
 * The parts of the suggestion popup (`SuggestionPopupParts` of `@penline/react`). `Popup` renders (while
 * open and positioned) a `<div data-penline-mention-suggestion data-open data-placement>` with
 * `position: fixed` below the trigger (above it when it would overflow the viewport bottom; its
 * `mousedown` default is prevented, so pressing anywhere on it keeps the focus in the editor),
 * through a portal to `document.body`, and provides the `SuggestionApi` to `List` (`<ul
 * role="listbox">`) and `Item` (`<li role="option">`, `aria-selected`, `data-selected`).
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const Suggestion = {
  Popup({ value, className, children }: SuggestionPartProps & { value: SuggestionApi }) {
    return (
      <Parts.Popup value={value as GenericApi<User>} attr="data-penline-mention-suggestion" className={className}>
        {children}
      </Parts.Popup>
    )
  },
  List({ className, children }: SuggestionPartProps) {
    return (
      <Parts.List as="ul" className={className}>
        {children}
      </Parts.List>
    )
  },
  Item({ index, className, children }: SuggestionItemProps) {
    return (
      <Parts.Item as="li" index={index} className={className}>
        {children}
      </Parts.Item>
    )
  },
}

type SuggestionParts = {
  popup: ComponentType<SuggestionPartProps & { value: SuggestionApi }>
  list: ComponentType<SuggestionPartProps>
  item: ComponentType<SuggestionItemProps>
}

export interface MentionSuggestionProps extends ViewCustomization<SuggestionParts> {
  editor: AnyEditor
  /** The content of an item; default the user's label. */
  renderItem?: (user: User, state: { index: number; selected: boolean }) => ReactNode
}

const joinClass = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ') || undefined

/**
 * Default suggestion popup of the mention plugin; render it once next to `EditorContent`. Stable
 * attributes: `data-penline-mention-suggestion`, `data-open` and `data-placement` on the popup,
 * `data-selected` on the highlighted item. `classNames.root` and `classNames.popup` both apply to the
 * popup. Hiding the popup part (`parts: { popup: false }`) renders nothing.
 */
export function MentionSuggestion({ editor, renderItem, parts, classNames }: MentionSuggestionProps) {
  const api = useSuggestion(editor)
  const P = resolveParts<SuggestionParts>(
    { popup: Suggestion.Popup, list: Suggestion.List, item: Suggestion.Item },
    parts,
  )
  if (!P.popup) return null
  const items = api.items.map((user, index) => {
    const content = renderItem ? renderItem(user, { index, selected: index === api.index }) : user.label
    return P.item ? (
      <P.item key={user.id} index={index} className={classNames?.item}>
        {content}
      </P.item>
    ) : null
  })
  return (
    <P.popup value={api} className={joinClass(classNames?.root, classNames?.popup)}>
      {P.list ? <P.list className={classNames?.list}>{items}</P.list> : null}
    </P.popup>
  )
}
