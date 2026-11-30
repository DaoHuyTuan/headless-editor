import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import type { AnyPlugin, Editor } from '@penline/core'
import { dataAttrs, resolveParts, type ViewCustomization } from '@penline/react'
import { HANDLE_ATTR, type BlockHandleStorage } from '@penline/block-handle'
import type { BlockMenuItem, BlockMenuState, BlockMenuStorage, BlockMenuTarget } from './index'

type AnyEditor = Editor<readonly AnyPlugin[]>

/** The attribute of the menu's root element. */
export const MENU_ATTR = 'data-penline-block-menu'

const storageOf = (editor: AnyEditor) => (editor.storage as unknown as { blockMenu?: BlockMenuStorage }).blockMenu
const CLOSED: BlockMenuState = { open: false, block: null, anchor: null, source: null, query: '', items: [], index: 0 }
const noop = () => () => {}
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

/** @experimental */
export interface BlockMenuGroup {
  /** The `group` of its items; undefined for ungrouped items. */
  label: string | undefined
  /** Its items with their index in `BlockMenuApi.items`. */
  items: { item: BlockMenuItem; index: number }[]
}

/** Where the menu goes (viewport coordinates): the anchor's left edge, top and bottom. */
export interface BlockMenuCoords {
  left: number
  top: number
  bottom: number
}

/** @experimental Level 4 customization API; may change without a deprecation cycle. */
export interface BlockMenuApi {
  open: boolean
  block: BlockMenuTarget | null
  source: 'pointer' | 'keyboard' | null
  query: string
  items: readonly BlockMenuItem[]
  /** `items` split into runs of one group. */
  groups: BlockMenuGroup[]
  index: number
  /**
   * Where the menu goes: the activation anchor (the handle's rect), following the block when the page
   * scrolls; the block's own rect without an anchor; null while closed or not laid out.
   */
  coords: BlockMenuCoords | null
  /** Runs item `i` (`storage.select`): closes and focuses the editor when it applied. */
  select(i: number): void
  /** Closes the menu; `focus` gives the focus back (to the handle after a keyboard open, else the editor). */
  close(options?: { focus?: boolean }): void
  setQuery(query: string): void
  /**
   * The popup root's props: keys (ArrowUp / ArrowDown wrapping, Home, End, Enter, Escape, Tab), the
   * focus-out close (through `ref`), and pointer moves kept from the document.
   */
  popupProps: {
    ref(el: HTMLElement | null): void
    onKeyDown(e: KeyboardEvent<HTMLElement>): void
    onPointerMove(e: PointerEvent<HTMLElement>): void
  }
  /** The `role="menu"` element's props (focused on open when there is no search field). */
  menuProps: {
    ref(el: HTMLElement | null): void
    role: 'menu'
    id: string
    'aria-label': string
    tabIndex: -1
    'aria-activedescendant'?: string
  }
  /** The search field's props (focused on open when rendered): it filters the items. */
  searchProps: {
    ref(el: HTMLInputElement | null): void
    type: 'text'
    value: string
    'aria-label': string
    'aria-controls': string
    'aria-activedescendant'?: string
    'aria-autocomplete': 'list'
    autoComplete: 'off'
    'data-part': 'search'
    onChange(e: ChangeEvent<HTMLInputElement>): void
  }
  /** Props of group `g`'s container; its label element gets `groupLabelId(g)` (only labelled groups). */
  groupProps(g: number): { role: 'group'; 'aria-labelledby'?: string }
  groupLabelId(g: number): string
  itemProps(i: number): {
    role: 'menuitem'
    id: string
    'data-selected'?: ''
    onMouseDown(e: MouseEvent): void
    onClick(e: MouseEvent): void
    onPointerMove(): void
  }
}

function groupsOf(items: readonly BlockMenuItem[]): BlockMenuGroup[] {
  const out: BlockMenuGroup[] = []
  items.forEach((item, index) => {
    const label = typeof item.group === 'string' ? item.group : undefined
    const last = out[out.length - 1]
    if (last && last.label === label) last.items.push({ item, index })
    else out.push({ label, items: [{ item, index }] })
  })
  return out
}

const PRINTABLE = /^\S$/u

/**
 * The block menu's behaviour for an editor that has the block menu plugin: its state (through
 * `useSyncExternalStore` on the plugin's storage), where it goes, and the props of its elements. On
 * open, the focus moves into the menu (the search field when rendered, else the `role="menu"`
 * element, with `aria-activedescendant` on the highlighted item). Keys: ArrowDown / ArrowUp move the
 * highlight (wrapping), Home / End, Enter runs the highlighted item, Escape closes and gives the focus
 * back (to the handle when opened by keyboard, else the editor), Tab closes the same way; without a
 * search field a printable key highlights the next item starting with it. A pointer press outside the
 * menu (but not on the handle of its block, whose activation closes it) closes it, and so does the focus
 * leaving it for another element; when it closes with the focus inside (its block removed, say), the
 * editor gets the focus. Pointer moves over the menu do not reach the document (the block handle does
 * not follow the pointer under it).
 * @experimental Level 4 customization API; may change without a deprecation cycle.
 */
export function useBlockMenu(editor: AnyEditor, { ariaLabel = 'Block actions', search = false }: { ariaLabel?: string; search?: boolean } = {}): BlockMenuApi {
  const storage = storageOf(editor)
  const state = useSyncExternalStore(storage?.subscribe ?? noop, storage?.getState ?? (() => CLOSED), () => CLOSED)
  const baseId = useId()
  const menuId = `${baseId}-menu`
  const itemId = (i: number) => `${baseId}-item-${i}`
  const popupEl = useRef<HTMLElement | null>(null)
  const [popupNode, setPopupNode] = useState<HTMLElement | null>(null)
  const menuEl = useRef<HTMLElement | null>(null)
  const searchEl = useRef<HTMLInputElement | null>(null)
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  // Where the anchor is relative to the block, so the menu follows the block on scroll.
  const offset = useRef<{ dx: number; dy: number; h: number } | null>(null)
  const { open, block, anchor } = state

  useIsomorphicLayoutEffect(() => {
    if (!open || !block) return
    const dom = editor.view?.renderer.elementAt(block.path)
    const r = dom?.getBoundingClientRect()
    offset.current = anchor && r ? { dx: anchor.left - r.left, dy: anchor.top - r.top, h: anchor.height } : null
    // Into the menu: the search field, else the menu element.
    ;(searchEl.current ?? menuEl.current)?.focus({ preventScroll: true })
    const el = popupEl.current
    return () => {
      // Closed with the focus inside (the popup is already gone, so the focus fell to the body): to the editor.
      const doc = el?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
      const now = doc?.activeElement ?? null
      // Still open (reopened for another block): the next opening takes the focus.
      if (storage?.getState().open) return
      if (doc && (!now || now === doc.body || (el && el.contains(now)))) editor.view?.focus()
    }
    // Per opening (block id and anchor), not per path change.
  }, [open, block?.id, anchor])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const onPointerDown = (e: Event) => {
      const el = popupEl.current
      if (el && e.target instanceof Node && el.contains(e.target)) return
      // A press on the handle of the menu's own block: its activation toggles the menu closed.
      const onHandle = e.target instanceof Element && e.target.closest(`[${HANDLE_ATTR}]`)
      const hover = (editor.storage as unknown as { blockHandle?: BlockHandleStorage }).blockHandle?.getState().hover
      if (onHandle && hover && hover.id === storage?.getState().block?.id) return
      storage?.close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', rerender, true)
    window.addEventListener('resize', rerender)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', rerender, true)
      window.removeEventListener('resize', rerender)
    }
  }, [open, storage])

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    document.getElementById(itemId(state.index))?.scrollIntoView?.({ block: 'nearest' })
  })

  const popupRef = useCallback((el: HTMLElement | null) => {
    popupEl.current = el
    setPopupNode(el)
  }, [])
  useEffect(() => {
    const el = popupNode
    if (!el) return
    const leave = (e: Event) => {
      const to = (e as FocusEvent).relatedTarget
      if (to instanceof Node && !el.contains(to)) storage?.close()
    }
    el.addEventListener('focusout', leave)
    return () => {
      el.removeEventListener('focusout', leave)
    }
  }, [popupNode, storage])

  let coords: BlockMenuCoords | null = null
  if (open && block) {
    const r = editor.view?.renderer.elementAt(block.path)?.getBoundingClientRect()
    const o = offset.current
    if (r && o) coords = { left: r.left + o.dx, top: r.top + o.dy, bottom: r.top + o.dy + o.h }
    else if (anchor) coords = { left: anchor.left, top: anchor.top, bottom: anchor.bottom }
    else if (r && (r.width > 0 || r.height > 0)) coords = { left: r.left, top: r.top, bottom: r.bottom }
  }

  const n = state.items.length
  const active = open && n > 0 ? itemId(state.index) : undefined
  const close = (options?: { focus?: boolean }) => storage?.close(options)
  const groups = groupsOf(state.items)
  const typeahead = (key: string) => {
    const k = key.toLocaleLowerCase()
    for (let step = 1; step <= n; step++) {
      const i = (state.index + step) % n
      if (state.items[i]!.title.toLocaleLowerCase().startsWith(k)) return storage?.setIndex(i)
    }
  }
  return {
    open,
    block,
    source: state.source,
    query: state.query,
    items: state.items,
    groups,
    index: state.index,
    coords,
    select: (i) => {
      storage?.select(i)
    },
    close,
    setQuery: (q) => storage?.setQuery(q),
    popupProps: {
      ref: popupRef,
      // The block handle follows the pointer through the document: not under the menu.
      onPointerMove: (e) => e.stopPropagation(),
      onKeyDown: (e) => {
        if (e.nativeEvent.isComposing) return
        const plain = !e.altKey && !e.ctrlKey && !e.metaKey
        switch (e.key) {
          case 'ArrowDown':
          case 'ArrowUp':
            e.preventDefault()
            storage?.move(e.key === 'ArrowDown' ? 1 : -1)
            return
          case 'Home':
          case 'End':
            if (search) return
            e.preventDefault()
            storage?.setIndex(e.key === 'Home' ? 0 : n - 1)
            return
          case 'Enter':
            e.preventDefault()
            if (n > 0) storage?.select()
            return
          case 'Escape':
          case 'Tab':
            e.preventDefault()
            e.stopPropagation()
            close({ focus: true })
            return
          default:
            if (!search && plain && PRINTABLE.test(e.key)) {
              e.preventDefault()
              typeahead(e.key)
            }
        }
      },
    },
    menuProps: {
      ref: (el) => {
        menuEl.current = el
      },
      role: 'menu',
      id: menuId,
      'aria-label': ariaLabel,
      tabIndex: -1,
      ...(active && !search ? { 'aria-activedescendant': active } : {}),
    },
    searchProps: {
      ref: (el) => {
        searchEl.current = el
      },
      type: 'text',
      value: state.query,
      'aria-label': `Filter ${ariaLabel.toLocaleLowerCase()}`,
      'aria-controls': menuId,
      ...(active ? { 'aria-activedescendant': active } : {}),
      'aria-autocomplete': 'list',
      autoComplete: 'off',
      'data-part': 'search',
      onChange: (e) => storage?.setQuery(e.target.value),
    },
    groupProps: (g) => ({ role: 'group', ...(groups[g]?.label !== undefined ? { 'aria-labelledby': `${baseId}-group-${g}` } : {}) }),
    groupLabelId: (g) => `${baseId}-group-${g}`,
    itemProps: (i) => ({
      role: 'menuitem',
      id: itemId(i),
      ...dataAttrs({ selected: i === state.index }),
      // The focus stays in the menu until the item runs (a focus-out closes it).
      onMouseDown: (e) => e.preventDefault(),
      onClick: (e) => {
        e.preventDefault()
        storage?.select(i)
      },
      onPointerMove: () => {
        if (i !== state.index) storage?.setIndex(i)
      },
    }),
  }
}

const BlockMenuContext = createContext<BlockMenuApi | null>(null)

/**
 * The `BlockMenuApi` provided by `BlockMenuParts.Popup`, for replacement parts.
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export function useBlockMenuContext(): BlockMenuApi {
  const value = useContext(BlockMenuContext)
  if (!value) throw new Error('@penline/block-menu: BlockMenu parts must be rendered inside <BlockMenuParts.Popup>')
  return value
}

/** @experimental */
export interface BlockMenuPartProps {
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface BlockMenuGroupProps extends BlockMenuPartProps {
  /** The group's position in `BlockMenuApi.groups`. */
  group: number
  /** Class of the label element. */
  labelClassName?: string
}

/** @experimental */
export interface BlockMenuItemProps extends BlockMenuPartProps {
  index: number
}

/** @experimental */
export interface BlockMenuSearchProps {
  className?: string
  placeholder?: string
}

const MARGIN = 8

function Popup({ value, className, children }: BlockMenuPartProps & { value: BlockMenuApi }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [place, setPlace] = useState<{ above: boolean; left: number | null }>({ above: false, left: null })
  // Below the anchor, unless it would overflow the viewport bottom and fits above; kept in the viewport horizontally.
  useIsomorphicLayoutEffect(() => {
    const el = ref.current
    if (!el || !value.coords || typeof window === 'undefined') return
    const height = el.offsetHeight
    const width = el.offsetWidth
    const above = value.coords.bottom + height > window.innerHeight && value.coords.top - height >= 0
    const max = window.innerWidth - width - MARGIN
    const left = value.coords.left > max ? Math.max(MARGIN, max) : null
    if (above !== place.above || left !== place.left) setPlace({ above, left })
  })
  if (!value.open || !value.coords || typeof document === 'undefined') return null
  const position: CSSProperties = place.above ? { top: value.coords.top, transform: 'translateY(-100%)' } : { top: value.coords.bottom }
  const setRef = (el: HTMLDivElement | null) => {
    ref.current = el
    value.popupProps.ref(el)
  }
  return createPortal(
    <BlockMenuContext.Provider value={value}>
      <div
        ref={setRef}
        {...{ [MENU_ATTR]: '' }}
        {...dataAttrs({ open: value.open })}
        data-placement={place.above ? 'top' : 'bottom'}
        className={className}
        style={{ position: 'fixed', left: place.left ?? value.coords.left, ...position }}
        onKeyDown={value.popupProps.onKeyDown}
        onPointerMove={value.popupProps.onPointerMove}
      >
        {children}
      </div>
    </BlockMenuContext.Provider>,
    document.body,
  )
}

/**
 * The parts of the block menu. `Popup` renders (while open and positioned) a
 * `<div data-penline-block-menu data-open data-placement>` with `position: fixed` below the anchor
 * (above it, `data-placement="top"`, when it would overflow the viewport bottom; moved left to stay in
 * the viewport), through a portal to `document.body`, and provides the `BlockMenuApi` to `Search`
 * (`<input data-part="search">`), `Menu` (`role="menu"`), `Group` (`role="group"`, labelled by its
 * label element, `data-part="group-label"`), `Item` (`role="menuitem"`, `data-selected`) and `Empty`
 * (`data-part="empty"`).
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export const BlockMenuParts = {
  Popup,
  Search({ className, placeholder }: BlockMenuSearchProps) {
    return <input {...useBlockMenuContext().searchProps} placeholder={placeholder} className={className} />
  },
  Menu({ className, children }: BlockMenuPartProps) {
    return (
      <div {...useBlockMenuContext().menuProps} className={className}>
        {children}
      </div>
    )
  },
  Group({ group, className, labelClassName, children }: BlockMenuGroupProps) {
    const api = useBlockMenuContext()
    const label = api.groups[group]?.label
    return (
      <div {...api.groupProps(group)} className={className}>
        {label !== undefined && (
          <div id={api.groupLabelId(group)} data-part="group-label" role="presentation" className={labelClassName}>
            {label}
          </div>
        )}
        {children}
      </div>
    )
  },
  Item({ index, className, children }: BlockMenuItemProps) {
    return (
      <div {...useBlockMenuContext().itemProps(index)} className={className}>
        {children}
      </div>
    )
  },
  Empty({ className, children }: BlockMenuPartProps) {
    return (
      <div data-part="empty" className={className}>
        {children}
      </div>
    )
  },
}

type Parts = {
  popup: ComponentType<BlockMenuPartProps & { value: BlockMenuApi }>
  search: ComponentType<BlockMenuSearchProps>
  menu: ComponentType<BlockMenuPartProps>
  group: ComponentType<BlockMenuGroupProps>
  item: ComponentType<BlockMenuItemProps>
  empty: ComponentType<BlockMenuPartProps>
}

export interface BlockMenuProps extends ViewCustomization<Parts> {
  /** Classes of the parts (`root` and `popup` both class the popup), plus `groupLabel` for the group labels. */
  classNames?: ViewCustomization<Parts>['classNames'] & { groupLabel?: string }
  editor: AnyEditor
  /** Renders a search field that filters the items (the plugin's `filter` option). Default false. */
  search?: boolean
  /** The search field's placeholder. Default `'Search actions…'`. */
  searchPlaceholder?: string
  /** The content of an item. Default: `<span data-part="icon">` (when it has one) and `<span data-part="title">`. */
  renderItem?: (item: BlockMenuItem, state: { index: number; selected: boolean }) => ReactNode
  /** The text shown when no item matches. Default `'No results'`. */
  emptyLabel?: ReactNode
  /** The menu's accessible name. Default `'Block actions'`. */
  ariaLabel?: string
}

const joinClass = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ') || undefined

function DefaultItemContent({ item }: { item: BlockMenuItem }) {
  return (
    <>
      {item.icon !== undefined && (
        <span data-part="icon" aria-hidden="true">
          {item.icon}
        </span>
      )}
      <span data-part="title">{item.title}</span>
    </>
  )
}

/**
 * Default block menu; render it once next to `EditorContent` (and `BlockHandle`). Opens when a block
 * handle is activated, at the handle, for that block (see `useBlockMenu` for the keys and the focus).
 * Stable attributes: `data-penline-block-menu`, `data-open` and `data-placement` on the popup,
 * `role="menu"` / `role="menuitem"`, `data-selected` on the highlighted item, `data-part` on the
 * search field (`search`), group labels (`group-label`), item content (`icon`, `title`) and the empty
 * message (`empty`). `parts` / `classNames` keys: `popup` (`classNames.root` too), `search`, `menu`,
 * `group`, `item`, `empty`; `classNames.groupLabel` classes the group labels.
 */
export function BlockMenu({
  editor,
  search = false,
  searchPlaceholder = 'Search actions…',
  renderItem,
  emptyLabel = 'No results',
  ariaLabel,
  parts,
  classNames,
}: BlockMenuProps) {
  const api = useBlockMenu(editor, { ariaLabel, search })
  const P = resolveParts<Parts>(
    {
      popup: BlockMenuParts.Popup,
      search: BlockMenuParts.Search,
      menu: BlockMenuParts.Menu,
      group: BlockMenuParts.Group,
      item: BlockMenuParts.Item,
      empty: BlockMenuParts.Empty,
    },
    parts,
  )
  if (!P.popup) return null
  const renderOne = ({ item, index }: { item: BlockMenuItem; index: number }) =>
    P.item ? (
      <P.item key={item.id} index={index} className={classNames?.item}>
        {renderItem ? renderItem(item, { index, selected: index === api.index }) : <DefaultItemContent item={item} />}
      </P.item>
    ) : null
  return (
    <P.popup value={api} className={joinClass(classNames?.root, classNames?.popup)}>
      {search && P.search && <P.search className={classNames?.search} placeholder={searchPlaceholder} />}
      {P.menu && (
        <P.menu className={classNames?.menu}>
          {api.items.length === 0
            ? P.empty && <P.empty className={classNames?.empty}>{emptyLabel}</P.empty>
            : api.groups.map((g, i) =>
                P.group ? (
                  <P.group key={`${i}-${g.label ?? ''}`} group={i} className={classNames?.group} labelClassName={classNames?.groupLabel}>
                    {g.items.map(renderOne)}
                  </P.group>
                ) : (
                  g.items.map(renderOne)
                ),
              )}
        </P.menu>
      )}
    </P.popup>
  )
}
