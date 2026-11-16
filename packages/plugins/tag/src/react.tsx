import { createContext, useContext, useEffect, useId, useReducer, type ComponentType, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { AnyPlugin, Editor, NodeViewPropsOf } from '@penline/core'
import { dataAttrs, resolveParts, usePluginState, type ViewCustomization } from '@penline/react'
import { entryCount, tag, TAG_COLORS, tagData, type TagItem, type TagState } from './index'

type AnyEditor = Editor<readonly AnyPlugin[]>
/** The tag commands, reached on an editor typed with any plugin list (the plugin name is `tag`). */
type TagEditor = Editor<readonly [typeof tag]>

// ---------------------------------------------------------------------------------------------
// Tag view
// ---------------------------------------------------------------------------------------------

/** @experimental Level 4 customization API; may change after M3 without a deprecation cycle. */
export interface TagInfo {
  label: string
  /** The tag's color (a `TAG_COLORS` name or a safe CSS color), or undefined. */
  color: string | undefined
  /** Whether `color` is a palette name (else a CSS color, or none). */
  named: boolean
}

/** The display data of a tag node view (its data, with an unsafe color dropped). @experimental */
export function useTag(props: NodeViewPropsOf<typeof tag>): TagInfo {
  const data = tagData(props.node.data) ?? { label: '' }
  return { label: data.label, color: data.color, named: (TAG_COLORS as readonly string[]).includes(data.color ?? '') }
}

const TagContext = createContext<TagInfo | null>(null)

/** The `TagInfo` provided by `Tag.Root`, for replacement parts. @experimental */
export function useTagContext(): TagInfo {
  const value = useContext(TagContext)
  if (!value) throw new Error('@penline/tag: Tag parts must be rendered inside <Tag.Root>')
  return value
}

/** @experimental */
export interface TagRootProps {
  value: TagInfo
  selected?: boolean
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface TagLabelProps {
  className?: string
}

/**
 * The parts of the tag view. `Root` is `<span data-penline-tag data-color? data-selected?>`; a CSS
 * color (not a palette name) is also set as the custom property `--penline-tag-color`. `Label` shows
 * `#label`.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const Tag = {
  Root({ value, selected, className, children }: TagRootProps) {
    const style = value.color && !value.named ? ({ '--penline-tag-color': value.color } as CSSProperties) : undefined
    return (
      <TagContext.Provider value={value}>
        <span
          data-penline-tag=""
          {...(value.color ? { 'data-color': value.color } : {})}
          {...dataAttrs({ selected })}
          className={className}
          style={style}
        >
          {children}
        </span>
      </TagContext.Provider>
    )
  },
  Label({ className }: TagLabelProps) {
    return <span className={className}>#{useTagContext().label}</span>
  },
}

type TagParts = { label: ComponentType<TagLabelProps> }

export type TagViewProps = NodeViewPropsOf<typeof tag> & ViewCustomization<TagParts>

/**
 * Default React node view of the tag plugin. Stable attributes: `data-penline-tag` on the root,
 * `data-color` when colored, `data-selected` when node-selected. `parts` / `classNames` keys: `root`, `label`.
 */
export function TagView({ parts, classNames, ...props }: TagViewProps) {
  const info = useTag(props)
  const P = resolveParts<TagParts>({ label: Tag.Label }, parts)
  return (
    <Tag.Root value={info} selected={props.selected} className={classNames?.root}>
      {P.label && <P.label className={classNames?.label} />}
    </Tag.Root>
  )
}

// ---------------------------------------------------------------------------------------------
// Suggestion popup
// ---------------------------------------------------------------------------------------------

/** An entry of the popup: an item, or the create entry (the last one). @experimental */
export type TagEntry = { type: 'item'; item: TagItem } | { type: 'create'; label: string }

/** @experimental Level 4 customization API; may change after M3 without a deprecation cycle. */
export interface TagSuggestionApi {
  open: boolean
  entries: readonly TagEntry[]
  index: number
  /** Viewport coords of the trigger (`editor.coordsAt(range.start)`); null while closed or unmounted. */
  coords: { left: number; top: number; bottom: number } | null
  /** Accepts `entries[i]` (no-op for an out-of-range index). */
  select(i: number): void
  /** Closes the popup; its trigger stays closed. */
  close(): void
  listProps: { role: 'listbox'; id: string }
  itemProps(i: number): {
    role: 'option'
    id: string
    'aria-selected': boolean
    'data-selected'?: ''
    'data-create'?: ''
    onMouseDown(e: MouseEvent): void
  }
}

/**
 * The tag suggestion popup's behaviour, as mention's `useSuggestion`: re-renders on tag plugin state
 * changes and, while open, on scroll and resize; sets `aria-controls` / `aria-activedescendant` on the
 * editor root; item `mousedown` selects and prevents its default (the editor keeps the focus).
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useTagSuggestion(editor: AnyEditor): TagSuggestionApi {
  const st: TagState = usePluginState(editor, tag)
  const [, reposition] = useReducer((n: number) => n + 1, 0)
  const listId = useId()
  const optionId = (i: number) => `${listId}-option-${i}`
  const entries: TagEntry[] = st.items.map((item) => ({ type: 'item', item }))
  if (st.create !== null) entries.push({ type: 'create', label: st.create })
  // -1: nothing highlighted (the create entry alone), so no active descendant.
  const active = st.open && st.index >= 0 && st.index < entryCount(st) ? optionId(st.index) : null
  useEffect(() => {
    if (!st.open || typeof window === 'undefined') return
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [st.open])
  useEffect(() => {
    const root = editor.view?.root
    if (!root || !active) return
    root.setAttribute('aria-controls', listId)
    root.setAttribute('aria-activedescendant', active)
    return () => {
      root.removeAttribute('aria-controls')
      root.removeAttribute('aria-activedescendant')
    }
  }, [editor, listId, active])
  const commands = (editor as unknown as TagEditor).commands
  const select = (i: number) => {
    const entry = entries[i]
    if (entry?.type === 'item') commands.insertTag(entry.item)
    else if (entry?.type === 'create') commands.createTag(entry.label)
  }
  return {
    open: st.open,
    entries,
    index: st.index,
    coords: st.open && st.range ? editor.coordsAt(st.range.start) : null,
    select,
    close: () => {
      commands.closeSuggestion()
    },
    listProps: { role: 'listbox', id: listId },
    itemProps: (i) => ({
      role: 'option',
      id: optionId(i),
      'aria-selected': i === st.index,
      ...dataAttrs({ selected: i === st.index, create: entries[i]?.type === 'create' }),
      onMouseDown: (e) => {
        e.preventDefault()
        select(i)
      },
    }),
  }
}

const SuggestionContext = createContext<TagSuggestionApi | null>(null)

/** The `TagSuggestionApi` provided by `TagSuggestionParts.Popup`, for replacement parts. @experimental */
export function useTagSuggestionContext(): TagSuggestionApi {
  const value = useContext(SuggestionContext)
  if (!value) throw new Error('@penline/tag: suggestion parts must be rendered inside <TagSuggestionParts.Popup>')
  return value
}

/** @experimental */
export interface TagSuggestionPartProps {
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface TagSuggestionItemProps extends TagSuggestionPartProps {
  index: number
}

/**
 * The parts of the tag suggestion popup. `Popup` renders (while open and positioned) a
 * `<div data-penline-tag-suggestion data-open>` with `position: fixed` below the trigger, through a
 * portal to `document.body` (its `mousedown` default is prevented), and provides the API to `List`
 * (`role="listbox"`) and `Item` (`role="option"`, `aria-selected`, `data-selected`, `data-create`).
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const TagSuggestionParts = {
  Popup({ value, className, children }: TagSuggestionPartProps & { value: TagSuggestionApi }) {
    if (!value.open || !value.coords || typeof document === 'undefined') return null
    return createPortal(
      <SuggestionContext.Provider value={value}>
        <div
          data-penline-tag-suggestion=""
          {...dataAttrs({ open: value.open })}
          className={className}
          style={{ position: 'fixed', left: value.coords.left, top: value.coords.bottom }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {children}
        </div>
      </SuggestionContext.Provider>,
      document.body,
    )
  },
  List({ className, children }: TagSuggestionPartProps) {
    return (
      <ul {...useTagSuggestionContext().listProps} className={className}>
        {children}
      </ul>
    )
  },
  Item({ index, className, children }: TagSuggestionItemProps) {
    return (
      <li {...useTagSuggestionContext().itemProps(index)} className={className}>
        {children}
      </li>
    )
  },
}

type SuggestionParts = {
  popup: ComponentType<TagSuggestionPartProps & { value: TagSuggestionApi }>
  list: ComponentType<TagSuggestionPartProps>
  item: ComponentType<TagSuggestionItemProps>
}

export interface TagSuggestionProps extends ViewCustomization<SuggestionParts> {
  editor: AnyEditor
  /** The content of an item; default `#label`. */
  renderItem?: (item: TagItem, state: { index: number; selected: boolean }) => ReactNode
  /** The content of the create entry; default `Create #label`. */
  renderCreate?: (label: string, state: { index: number; selected: boolean }) => ReactNode
}

const joinClass = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ') || undefined

/**
 * Default suggestion popup of the tag plugin; render it once next to `EditorContent` (next to
 * `MentionSuggestion` if both plugins are used: at most one of them is open at a time). Stable
 * attributes: `data-penline-tag-suggestion` and `data-open` on the popup, `data-selected` on the
 * highlighted item, `data-create` on the create entry. `classNames.root` and `classNames.popup` both
 * apply to the popup. `parts: { popup: false }` renders nothing.
 */
export function TagSuggestion({ editor, renderItem, renderCreate, parts, classNames }: TagSuggestionProps) {
  const api = useTagSuggestion(editor)
  const P = resolveParts<SuggestionParts>(
    { popup: TagSuggestionParts.Popup, list: TagSuggestionParts.List, item: TagSuggestionParts.Item },
    parts,
  )
  if (!P.popup) return null
  const items = api.entries.map((entry, index) => {
    const state = { index, selected: index === api.index }
    const content =
      entry.type === 'item'
        ? renderItem
          ? renderItem(entry.item, state)
          : `#${entry.item.label}`
        : renderCreate
          ? renderCreate(entry.label, state)
          : `Create #${entry.label}`
    const key = entry.type === 'item' ? `i:${entry.item.id ?? entry.item.label}:${index}` : 'create'
    return P.item ? (
      <P.item key={key} index={index} className={classNames?.item}>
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
