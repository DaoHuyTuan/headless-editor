import { createContext, useContext, useEffect, useId, useReducer, type ComponentType, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { AnyPlugin, Editor } from '@penline/core'
import { dataAttrs, resolveParts, usePluginState, type ViewCustomization } from '@penline/react'
import { slashMenu, type SlashItem, type SlashMenuState } from './index'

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

function groupsOf(items: readonly SlashItem[]): SlashMenuGroup[] {
  const groups: SlashMenuGroup[] = []
  items.forEach((item, index) => {
    const label = typeof item.group === 'string' ? item.group : undefined
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push({ item, index })
    else groups.push({ label, items: [{ item, index }] })
  })
  return groups
}

/**
 * The slash menu's behaviour for an editor that has the slash menu plugin. Re-renders on its plugin
 * state changes, and while open on any scroll or window resize, so `coords` follow the trigger. While
 * open the editor root gets `aria-controls` (the list) and, while an option is highlighted,
 * `aria-activedescendant`. Item `mousedown` selects and prevents its default, so the editor keeps the
 * focus (a blur would close the menu).
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useSlashMenu(editor: AnyEditor, { ariaLabel = 'Commands' }: { ariaLabel?: string } = {}): SlashMenuApi {
  const st: SlashMenuState = usePluginState(editor, slashMenu)
  const [, reposition] = useReducer((n: number) => n + 1, 0)
  const listId = useId()
  const optionId = (i: number) => `${listId}-option-${i}`
  const groupLabelId = (g: number) => `${listId}-group-${g}`
  const active = st.open && st.items.length > 0 ? optionId(st.index) : null
  useEffect(() => {
    if (!st.open || typeof window === 'undefined') return
    // Capture: scroll events don't bubble, and a scrolling ancestor of the editor moves it too.
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [st.open])
  useEffect(() => {
    const root = editor.view?.root
    if (!root || !st.open) return
    root.setAttribute('aria-controls', listId)
    if (active) root.setAttribute('aria-activedescendant', active)
    return () => {
      root.removeAttribute('aria-controls')
      root.removeAttribute('aria-activedescendant')
    }
  }, [editor, listId, st.open, active])
  // Keep the highlighted option visible in a scrolling popup (after the render that moved it).
  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const option = document.getElementById(active)
    if (option && typeof option.scrollIntoView === 'function') option.scrollIntoView({ block: 'nearest' })
  }, [active])
  const commands = (editor as unknown as SlashEditor).commands
  const select = (i: number) => {
    if (st.items[i]) commands.selectSlashItem(i)
  }
  const groups = groupsOf(st.items)
  return {
    open: st.open,
    query: st.query,
    items: st.items,
    groups,
    index: st.index,
    coords: st.open && st.range ? editor.coordsAt(st.range.start) : null,
    select,
    close: () => {
      commands.closeSlashMenu()
    },
    listProps: { role: 'listbox', id: listId, 'aria-label': ariaLabel },
    groupProps: (g) => ({ role: 'group', ...(groups[g]?.label !== undefined ? { 'aria-labelledby': groupLabelId(g) } : {}) }),
    groupLabelId,
    itemProps: (i) => ({
      role: 'option',
      id: optionId(i),
      'aria-selected': i === st.index,
      ...dataAttrs({ selected: i === st.index }),
      onMouseDown: (e) => {
        e.preventDefault()
        select(i)
      },
    }),
  }
}

const SlashMenuContext = createContext<SlashMenuApi | null>(null)

/**
 * The `SlashMenuApi` provided by `SlashMenuParts.Popup`, for replacement parts.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export function useSlashMenuContext(): SlashMenuApi {
  const value = useContext(SlashMenuContext)
  if (!value) throw new Error('@penline/slash-menu: SlashMenu parts must be rendered inside <SlashMenuParts.Popup>')
  return value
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
 * The parts of the slash menu. `Popup` renders (while open and positioned) a
 * `<div data-penline-slash-menu data-open>` with `position: fixed` below the trigger, through a portal
 * to `document.body` (its `mousedown` default is prevented, so pressing on it keeps the focus in the
 * editor), and provides the `SlashMenuApi` to `List` (`role="listbox"`), `Group` (`role="group"`,
 * labelled by its label element), `Item` (`role="option"`, `aria-selected`, `data-selected`) and
 * `Empty` (`data-part="empty"`, shown when nothing matches).
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const SlashMenuParts = {
  Popup({ value, className, children }: SlashMenuPartProps & { value: SlashMenuApi }) {
    if (!value.open || !value.coords || typeof document === 'undefined') return null
    return createPortal(
      <SlashMenuContext.Provider value={value}>
        <div
          data-penline-slash-menu=""
          {...dataAttrs({ open: value.open })}
          className={className}
          style={{ position: 'fixed', left: value.coords.left, top: value.coords.bottom }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {children}
        </div>
      </SlashMenuContext.Provider>,
      document.body,
    )
  },
  List({ className, children }: SlashMenuPartProps) {
    return (
      <div {...useSlashMenuContext().listProps} className={className}>
        {children}
      </div>
    )
  },
  Group({ group, className, labelClassName, children }: SlashMenuGroupProps) {
    const api = useSlashMenuContext()
    const label = api.groups[group]?.label
    return (
      <div {...api.groupProps(group)} className={className}>
        {label !== undefined && (
          <div id={api.groupLabelId(group)} data-part="group-label" className={labelClassName}>
            {label}
          </div>
        )}
        {children}
      </div>
    )
  },
  Item({ index, className, children }: SlashMenuItemProps) {
    return (
      <div {...useSlashMenuContext().itemProps(index)} className={className}>
        {children}
      </div>
    )
  },
  Empty({ className, children }: SlashMenuPartProps) {
    return (
      <div data-part="empty" className={className}>
        {children}
      </div>
    )
  },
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
 * `data-penline-slash-menu` and `data-open` on the popup, `data-selected` on the highlighted option,
 * `data-part` on the group label (`group-label`), the item content (`icon`, `title`, `description`)
 * and the empty message (`empty`). `parts` / `classNames` keys: `popup` (`classNames.root` too),
 * `list`, `group`, `item`, `empty`; `classNames.groupLabel` classes the group labels. Hiding the
 * popup part (`parts: { popup: false }`) renders nothing. A visually hidden, always-mounted live
 * region (`data-penline-slash-menu-status`, `role="status"`) announces `emptyLabel` when nothing matches.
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
      <div data-penline-slash-menu-status="" role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
        {api.open && api.items.length === 0 ? emptyLabel : null}
      </div>
    </>
  )
}

const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
} as const
