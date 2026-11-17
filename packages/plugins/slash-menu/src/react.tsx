import type { ComponentType, MouseEvent, ReactNode } from 'react'
import type { AnyPlugin, Editor } from '@penline/core'
import {
  resolveParts,
  SuggestionPopupParts,
  useSuggestionPopup,
  useSuggestionPopupContext,
  type SuggestionPopupApi,
  type ViewCustomization,
} from '@penline/react'
import { slashMenu, type SlashItem } from './index'

type AnyEditor = Editor<readonly AnyPlugin[]>
/** The slash menu commands, reached on an editor typed with any plugin list (the plugin name is `slashMenu`). */
type SlashEditor = Editor<readonly [typeof slashMenu]>

/** @experimental */
export interface SlashMenuGroup {
  /** The `group` of its items; undefined for ungrouped items. */
  label: string | undefined
  /** Its items with their index in `SlashMenuApi.items`. */
  items: { item: SlashItem; index: number }[]
}

/** @experimental Level 4 customization API; may change after M3 without a deprecation cycle. */
export interface SlashMenuApi {
  open: boolean
  query: string
  items: readonly SlashItem[]
  /** `items` split into runs of one group (the plugin keeps a group's items together). */
  groups: SlashMenuGroup[]
  index: number
  /** Viewport coords of the trigger (`editor.coordsAt(range.start)`); null while closed or unmounted. */
  coords: { left: number; top: number; bottom: number } | null
  /** Deletes the `/query` text and runs `items[i]` (no-op for an out-of-range index). */
  select(i: number): void
  /** Closes the menu; its trigger stays closed and its text stays. */
  close(): void
  listProps: { role: 'listbox'; id: string; 'aria-label': string }
  /** Props of group `g`'s container; its label element gets `groupLabelId(g)` (only labelled groups). */
  groupProps(g: number): { role: 'group'; 'aria-labelledby'?: string }
  groupLabelId(g: number): string
  itemProps(i: number): {
    role: 'option'
    id: string
    'aria-selected': boolean
    'data-selected'?: ''
    onMouseDown(e: MouseEvent): void
  }
}

/** The full API: `@penline/react`'s, with the listbox always named. */
type FullApi = SuggestionPopupApi<SlashItem> & SlashMenuApi

const groupOf = (item: SlashItem) => (typeof item.group === 'string' ? item.group : undefined)

/**
 * The slash menu's behaviour: `useSuggestionPopup` of `@penline/react` for the slash menu plugin, its items
 * grouped by `SlashItem.group`. Re-renders on its plugin state changes, and while open on any scroll
 * or window resize, so `coords` follow the trigger. While open the editor root gets `aria-haspopup`,
 * `aria-autocomplete`, `aria-controls` (the list) and, while an option is highlighted,
 * `aria-activedescendant`; the highlighted option is scrolled into view. Item `mousedown` runs
 * `selectSlashItem(i)` and prevents its default, so the editor keeps the focus (a blur would close
 * the menu); `close` runs `closeSlashMenu`.
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useSlashMenu(editor: AnyEditor, { ariaLabel = 'Commands' }: { ariaLabel?: string } = {}): SlashMenuApi {
  const commands = (editor as unknown as SlashEditor).commands
  return useSuggestionPopup(editor, slashMenu, {
    ariaLabel,
    groupOf,
    onSelect: (_entry, i) => {
      commands.selectSlashItem(i)
    },
  }) as FullApi
}

/**
 * The `SlashMenuApi` provided by `SlashMenuParts.Popup`, for replacement parts.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export function useSlashMenuContext(): SlashMenuApi {
  return useSuggestionPopupContext<FullApi>('@penline/slash-menu: SlashMenu parts must be rendered inside <SlashMenuParts.Popup>')
}

/** @experimental */
export interface SlashMenuPartProps {
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface SlashMenuGroupProps extends SlashMenuPartProps {
  /** The group's position in `SlashMenuApi.groups`. */
  group: number
  /** Class of the label element. */
  labelClassName?: string
}

/** @experimental */
export interface SlashMenuItemProps extends SlashMenuPartProps {
  index: number
}

/**
 * The parts of the slash menu (`SuggestionPopupParts` of `@penline/react`). `Popup` renders (while open and
 * positioned) a `<div data-penline-slash-menu data-open data-placement>` with `position: fixed` below
 * the trigger (above it when it would overflow the viewport bottom), through a portal to
 * `document.body` (its `mousedown` default is prevented, so pressing on it keeps the focus in the
 * editor), and provides the `SlashMenuApi` to `List` (`role="listbox"`), `Group` (`role="group"`,
 * labelled by its label element), `Item` (`role="option"`, `aria-selected`, `data-selected`) and
 * `Empty` (`data-part="empty"`, shown when nothing matches).
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const SlashMenuParts = {
  Popup({ value, className, children }: SlashMenuPartProps & { value: SlashMenuApi }) {
    return (
      <SuggestionPopupParts.Popup value={value as FullApi} attr="data-penline-slash-menu" className={className}>
        {children}
      </SuggestionPopupParts.Popup>
    )
  },
  List: SuggestionPopupParts.List as ComponentType<SlashMenuPartProps>,
  Group: SuggestionPopupParts.Group as ComponentType<SlashMenuGroupProps>,
  Item: SuggestionPopupParts.Item as ComponentType<SlashMenuItemProps>,
  Empty: SuggestionPopupParts.Empty as ComponentType<SlashMenuPartProps>,
}

type Parts = {
  popup: ComponentType<SlashMenuPartProps & { value: SlashMenuApi }>
  list: ComponentType<SlashMenuPartProps>
  group: ComponentType<SlashMenuGroupProps>
  item: ComponentType<SlashMenuItemProps>
  empty: ComponentType<SlashMenuPartProps>
}

export interface SlashMenuProps extends ViewCustomization<Parts> {
  /** Classes of the parts (`root` and `popup` both class the popup), plus `groupLabel` for the group labels. */
  classNames?: ViewCustomization<Parts>['classNames'] & { groupLabel?: string }
  editor: AnyEditor
  /**
   * The content of an item. Default: `<span data-part="icon">` (when the item has one),
   * `<span data-part="title">` and `<span data-part="description">` (when it has one).
   */
  renderItem?: (item: SlashItem, state: { index: number; selected: boolean }) => ReactNode
  /** The text of the empty part, also announced by the live region. Default `'No results'`. */
  emptyLabel?: ReactNode
  /** The listbox's accessible name. Default `'Commands'`. */
  ariaLabel?: string
}

const joinClass = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ') || undefined

function DefaultItemContent({ item }: { item: SlashItem }) {
  return (
    <>
      {item.icon !== undefined && (
        <span data-part="icon" aria-hidden="true">
          {item.icon}
        </span>
      )}
      <span data-part="title">{item.title}</span>
      {item.description !== undefined && <span data-part="description">{item.description}</span>}
    </>
  )
}

/**
 * Default popup of the slash menu plugin; render it once next to `EditorContent`. Stable attributes:
 * `data-penline-slash-menu`, `data-open` and `data-placement` on the popup, `data-selected` on the
 * highlighted option, `data-part` on the group label (`group-label`), the item content (`icon`,
 * `title`, `description`) and the empty message (`empty`). `parts` / `classNames` keys: `popup`
 * (`classNames.root` too), `list`, `group`, `item`, `empty`; `classNames.groupLabel` classes the
 * group labels. Hiding the popup part (`parts: { popup: false }`) renders nothing. A visually hidden,
 * always-mounted live region (`data-penline-slash-menu-status`, `role="status"`) announces
 * `emptyLabel` when nothing matches.
 */
export function SlashMenu({ editor, renderItem, emptyLabel = 'No results', ariaLabel, parts, classNames }: SlashMenuProps) {
  const api = useSlashMenu(editor, { ariaLabel })
  const P = resolveParts<Parts>(
    {
      popup: SlashMenuParts.Popup,
      list: SlashMenuParts.List,
      group: SlashMenuParts.Group,
      item: SlashMenuParts.Item,
      empty: SlashMenuParts.Empty,
    },
    parts,
  )
  if (!P.popup) return null
  const renderOne = ({ item, index }: { item: SlashItem; index: number }) =>
    P.item ? (
      <P.item key={item.id} index={index} className={classNames?.item}>
        {renderItem ? renderItem(item, { index, selected: index === api.index }) : <DefaultItemContent item={item} />}
      </P.item>
    ) : null
  const body =
    api.items.length === 0
      ? P.empty && <P.empty className={classNames?.empty}>{emptyLabel}</P.empty>
      : P.list && (
          <P.list className={classNames?.list}>
            {api.groups.map((g, i) =>
              P.group ? (
                <P.group key={`${i}-${g.label ?? ''}`} group={i} className={classNames?.group} labelClassName={classNames?.groupLabel}>
                  {g.items.map(renderOne)}
                </P.group>
              ) : (
                g.items.map(renderOne)
              ),
            )}
          </P.list>
        )
  return (
    <>
      <P.popup value={api} className={joinClass(classNames?.root, classNames?.popup)}>
        {body}
      </P.popup>
      {/* Always mounted, so screen readers announce "No results" when it appears in it. */}
      <SuggestionPopupParts.Status attr="data-penline-slash-menu-status">
        {api.open && api.items.length === 0 ? emptyLabel : null}
      </SuggestionPopupParts.Status>
    </>
  )
}
