import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  getSuggestion,
  type AnyPlugin,
  type Editor,
  type StateOf,
  type SuggestionEntry,
  type SuggestionState,
} from '@penline/core'
import { dataAttrs } from './customization'
import { useEditorState } from './use-editor-state'

type AnyEditor = Editor<readonly AnyPlugin[]>

/** The item type of a suggestion plugin (from its `SuggestionState`). */
type ItemOf<P> = StateOf<P> extends SuggestionState<infer I, infer _E> ? I : unknown
/** The extra entry type of a suggestion plugin. */
type ExtraOf<P> = StateOf<P> extends SuggestionState<infer _I, infer E> ? E : never

/** A run of items of one group (`UseSuggestionPopupOptions.groupOf`), with their index among the entries. @experimental */
export interface SuggestionPopupGroup<Item> {
  /** The group of its items; undefined for ungrouped items. */
  label: string | undefined
  items: { item: Item; index: number }[]
}

/**
 * What `useSuggestionPopup` returns: the popup state, its position and the props of its elements.
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export interface SuggestionPopupApi<Item = unknown, Extra = never> {
  open: boolean
  query: string
  /** Whether the results of `query` are still awaited. */
  pending: boolean
  items: readonly Item[]
  /** The extra entries after the items (e.g. a "Create" entry). */
  extras: readonly Extra[]
  /** `items` then `extras`, in the order of their indexes. */
  entries: readonly SuggestionEntry<Item, Extra>[]
  /** `items` split into runs of one group (one unlabelled group without `groupOf`). */
  groups: SuggestionPopupGroup<Item>[]
  /** The highlighted entry, -1 for none. */
  index: number
  /** Viewport coords of the trigger (`editor.coordsAt(range.start)`); null while closed or unmounted. */
  coords: { left: number; top: number; bottom: number } | null
  /** Accepts entry `i` (no-op for an out-of-range index). */
  select(i: number): void
  /** Closes the popup; its trigger stays closed. */
  close(): void
  listProps: { role: 'listbox'; id: string; 'aria-label'?: string }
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

/** @experimental */
export interface UseSuggestionPopupOptions<Item, Extra = never> {
  /** The listbox's accessible name (`aria-label`). */
  ariaLabel?: string
  /** The group of an item, for `groups` (the plugin should keep a group's items together). */
  groupOf?: (item: Item) => string | undefined
  /**
   * What `select(i)` (and an item's `mousedown`) runs, e.g. `editor.commands.insertMention(user)`.
   * Default: the plugin's accept command (`getSuggestion(editor, name).accept(i)`).
   */
  onSelect?: (entry: SuggestionEntry<Item, Extra>, index: number) => void
}

/** `useLayoutEffect` in a browser, `useEffect` on the server (no SSR warning). */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

function groupsOf<Item>(items: readonly Item[], groupOf: ((item: Item) => string | undefined) | undefined): SuggestionPopupGroup<Item>[] {
  const groups: SuggestionPopupGroup<Item>[] = []
  items.forEach((item, index) => {
    const group = groupOf?.(item)
    const label = typeof group === 'string' ? group : undefined
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push({ item, index })
    else groups.push({ label, items: [{ item, index }] })
  })
  return groups
}

/**
 * The behaviour of a suggestion popup for `plugin`, a plugin built with `defineSuggestion` (from
 * `@penline/core`; its state is read by the plugin's name). Re-renders on the plugin's state changes,
 * and while open on any scroll (of the page or a scrolling ancestor) or window resize, so `coords`
 * follow the trigger. While open, the editor root gets `aria-haspopup="listbox"`,
 * `aria-autocomplete="list"`, `aria-controls` (the list) and, while an entry is highlighted,
 * `aria-activedescendant` (no `aria-expanded`: ARIA 1.2 does not allow it on a textbox); closing
 * restores the values the root had. The highlighted option is scrolled into view. Item `mousedown`
 * selects (`onSelect`, default the plugin's accept command, an `extend` override included) and
 * prevents its default, so the editor keeps the focus (a blur would close the popup). `close` runs
 * the plugin's close command.
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useSuggestionPopup<P extends AnyPlugin>(
  editor: AnyEditor,
  plugin: P,
  { ariaLabel, groupOf, onSelect }: UseSuggestionPopupOptions<ItemOf<P>, ExtraOf<P>> = {},
): SuggestionPopupApi<ItemOf<P>, ExtraOf<P>> {
  type Item = ItemOf<P>
  type Extra = ExtraOf<P>
  const name = plugin.name
  const st = useEditorState(
    editor,
    (_state, ed) => ed.getPluginState<SuggestionState<Item, Extra> | undefined>(name),
    Object.is,
  )
  const [, reposition] = useReducer((n: number) => n + 1, 0)
  const listId = useId()
  const optionId = (i: number) => `${listId}-option-${i}`
  const groupLabelId = (g: number) => `${listId}-group-${g}`
  const open = st?.open === true
  const items = st?.items ?? []
  const extras = st?.extras ?? []
  const index = st?.index ?? -1
  const count = items.length + extras.length
  const active = open && index >= 0 && index < count ? optionId(index) : null
  useEffect(() => {
    if (!open || typeof window === 'undefined') return
    // Capture: scroll events don't bubble, and a scrolling ancestor of the editor moves it too.
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [open])
  useEffect(() => {
    const root = editor.view?.root
    if (!root || !open) return
    const attrs: Record<string, string> = {
      'aria-haspopup': 'listbox',
      'aria-autocomplete': 'list',
      'aria-controls': listId,
      ...(active ? { 'aria-activedescendant': active } : {}),
    }
    // Only what this effect set is undone, back to the values the root had before.
    const previous = Object.keys(attrs).map((attr) => [attr, root.getAttribute(attr)] as const)
    for (const [attr, value] of Object.entries(attrs)) root.setAttribute(attr, value)
    return () => {
      for (const [attr, value] of previous) {
        if (value === null) root.removeAttribute(attr)
        else root.setAttribute(attr, value)
      }
    }
  }, [editor, listId, open, active])
  // Keep the highlighted option visible in a scrolling popup (after the render that moved it).
  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const option = document.getElementById(active)
    if (option && typeof option.scrollIntoView === 'function') option.scrollIntoView({ block: 'nearest' })
  }, [active])
  const entries: SuggestionEntry<Item, Extra>[] = [
    ...items.map((item): SuggestionEntry<Item, Extra> => ({ type: 'item', item })),
    ...extras.map((extra): SuggestionEntry<Item, Extra> => ({ type: 'extra', extra })),
  ]
  const select = (i: number) => {
    const entry = Number.isInteger(i) && i >= 0 ? entries[i] : undefined
    if (!entry) return
    if (onSelect) onSelect(entry, i)
    else getSuggestion(editor, name)?.accept(i)
  }
  const groups = groupsOf(items, groupOf)
  return {
    open,
    query: st?.query ?? '',
    pending: st?.pending === true,
    items,
    extras,
    entries,
    groups,
    index,
    coords: open && st?.range ? editor.coordsAt(st.range.start) : null,
    select,
    close: () => {
      getSuggestion(editor, name)?.close()
    },
    listProps: { role: 'listbox', id: listId, ...(ariaLabel !== undefined ? { 'aria-label': ariaLabel } : {}) },
    groupProps: (g) => ({ role: 'group', ...(groups[g]?.label !== undefined ? { 'aria-labelledby': groupLabelId(g) } : {}) }),
    groupLabelId,
    itemProps: (i) => ({
      role: 'option',
      id: optionId(i),
      'aria-selected': i === index,
      ...dataAttrs({ selected: i === index }),
      onMouseDown: (e) => {
        e.preventDefault()
        select(i)
      },
    }),
  }
}

/**
 * What the parts read from the API they are given: a `SuggestionPopupApi`, or a plugin's API built on one
 * (its own entry types, extra item props).
 * @experimental
 */
export type SuggestionPopupPartsApi = Pick<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  SuggestionPopupApi<any, any>,
  'open' | 'coords' | 'groups' | 'listProps' | 'groupProps' | 'groupLabelId' | 'itemProps'
>

const PopupContext = createContext<SuggestionPopupPartsApi | null>(null)

/**
 * The API provided by `SuggestionPopupParts.Popup` (its `value`), for replacement parts. Throws outside a
 * popup (with `message` when given).
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export function useSuggestionPopupContext<A extends SuggestionPopupPartsApi = SuggestionPopupApi<unknown, unknown>>(message?: string): A {
  const value = useContext(PopupContext)
  if (!value) throw new Error(message ?? '@penline/react: suggestion parts must be rendered inside <SuggestionPopupParts.Popup>')
  return value as A
}

/** @experimental */
export interface SuggestionPopupPartProps {
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface SuggestionPopupRootProps extends SuggestionPopupPartProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value: SuggestionPopupPartsApi
  /** The stable attribute of the popup element (`data-penline-mention-suggestion`). Default `data-penline-suggestion`. */
  attr?: string
}

/** @experimental */
export interface SuggestionPopupListProps extends SuggestionPopupPartProps {
  /** The element. Default `div`. */
  as?: 'div' | 'ul'
}

/** @experimental */
export interface SuggestionPopupGroupProps extends SuggestionPopupPartProps {
  /** The group's position in `SuggestionPopupApi.groups`. */
  group: number
  /** Class of the label element. */
  labelClassName?: string
}

/** @experimental */
export interface SuggestionPopupItemProps extends SuggestionPopupPartProps {
  index: number
  /** The element. Default `div`. */
  as?: 'div' | 'li'
}

/** @experimental */
export interface SuggestionPopupStatusProps {
  /** The stable attribute of the region. Default `data-penline-suggestion-status`. */
  attr?: string
  /** What is announced; render it only when it applies (e.g. "No results" while nothing matches). */
  children?: ReactNode
}

/** A visually hidden element, still read by screen readers. */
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

function Popup({ value, attr = 'data-penline-suggestion', className, children }: SuggestionPopupRootProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [above, setAbove] = useState(false)
  // Below the trigger, unless the popup would overflow the viewport bottom and fits above it.
  useIsomorphicLayoutEffect(() => {
    const el = ref.current
    if (!el || !value.coords || typeof window === 'undefined') return
    const height = el.offsetHeight
    const flip = value.coords.bottom + height > window.innerHeight && value.coords.top - height >= 0
    if (flip !== above) setAbove(flip)
  })
  if (!value.open || !value.coords || typeof document === 'undefined') return null
  const position = above
    ? { top: value.coords.top, transform: 'translateY(-100%)' }
    : { top: value.coords.bottom }
  return createPortal(
    <PopupContext.Provider value={value}>
      <div
        ref={ref}
        {...{ [attr]: '' }}
        {...dataAttrs({ open: value.open })}
        data-placement={above ? 'top' : 'bottom'}
        className={className}
        style={{ position: 'fixed', left: value.coords.left, ...position }}
        // A press anywhere on the popup (padding, scrollbar, not only an item) must not blur the
        // editor: a blur closes the popup.
        onMouseDown={(e) => e.preventDefault()}
      >
        {children}
      </div>
    </PopupContext.Provider>,
    document.body,
  )
}

/**
 * The parts of a suggestion popup, for `useSuggestionPopup`'s API. `Popup` renders (while open and
 * positioned) a `<div {attr} data-open data-placement>` with `position: fixed` below the trigger (above
 * it, `data-placement="top"`, when it would overflow the viewport bottom), through a portal to
 * `document.body` (its `mousedown` default is prevented, so pressing on it keeps the focus in the
 * editor), and provides the API to `List` (`role="listbox"`), `Group` (`role="group"`, labelled by its
 * label element, `data-part="group-label"`), `Item` (`role="option"`, `aria-selected`,
 * `data-selected`) and `Empty` (`data-part="empty"`). `Status` is a visually hidden live region
 * (`role="status"`): render it always (outside `Popup`), so what appears in it is announced.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const SuggestionPopupParts = {
  Popup,
  List({ as = 'div', className, children }: SuggestionPopupListProps) {
    const Tag = as
    return (
      <Tag {...useSuggestionPopupContext().listProps} className={className}>
        {children}
      </Tag>
    )
  },
  Group({ group, className, labelClassName, children }: SuggestionPopupGroupProps) {
    const api = useSuggestionPopupContext()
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
  Item({ index, as = 'div', className, children }: SuggestionPopupItemProps) {
    const Tag = as
    return (
      <Tag {...useSuggestionPopupContext().itemProps(index)} className={className}>
        {children}
      </Tag>
    )
  },
  Empty({ className, children }: SuggestionPopupPartProps) {
    return (
      <div data-part="empty" className={className}>
        {children}
      </div>
    )
  },
  Status({ attr = 'data-penline-suggestion-status', children }: SuggestionPopupStatusProps) {
    return (
      <div {...{ [attr]: '' }} role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
        {children}
      </div>
    )
  },
}
