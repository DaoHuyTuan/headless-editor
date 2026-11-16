import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useState,
  type ChangeEvent,
  type ComponentType,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { comparePoint, isNodeSelection, mainRange, toRange, type AnyPlugin, type Editor, type EditorState } from '@penline/core'
import { dataAttrs, resolveParts, useEditorState, type ViewCustomization } from '@penline/react'
import { link, linkAt, safeHref, type LinkAt, type LinkStorage } from './index'

type AnyEditor = Editor<readonly AnyPlugin[]>
/** The link commands, reached on an editor typed with any plugin list (the plugin name is `link`). */
type LinkEditor = Editor<readonly [typeof link]>

const sameLink = (a: LinkAt | null, b: LinkAt | null): boolean =>
  a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b))

/** Whether the main range has text selected (not a caret, not a node). */
const hasRange = (state: EditorState): boolean => {
  const sel = state.selection
  if (!sel || isNodeSelection(sel)) return false
  const r = toRange(mainRange(sel))
  return comparePoint(r.start, r.end) !== 0
}

/** @experimental Level 4 customization API; may change without a deprecation cycle. */
export interface LinkPopoverApi {
  /** Whether the popover shows: `editing`, or the focused editor's main caret / range is in a link. */
  open: boolean
  /** Whether the URL input shows (after `Mod-k` or `edit()`). */
  editing: boolean
  /** The link around the main range (`linkAt`). */
  link: LinkAt | null
  /** Viewport coords of the link start (or the main range start while editing a new link); null while closed. */
  coords: { left: number; top: number; bottom: number } | null
  /** The URL input's value. */
  value: string
  /** Whether the last submitted URL was rejected (unsafe, or no place to link). */
  invalid: boolean
  /** Shows the URL input, filled with the current link's href. */
  edit(): void
  /**
   * Applies the input: an empty value removes the link; otherwise the main range, or the link around
   * the caret, gets the link; a caret outside any link gets the URL inserted linked. A `www.` URL gets
   * `https://`. Returns false (and sets `invalid`) for an unsafe URL. Focus goes back to the editor.
   */
  submit(): boolean
  /** Removes the link around the selection and gives the focus back to the editor. */
  remove(): void
  /**
   * Leaves the input (or hides the preview until the selection moves). Gives the focus back to the
   * editor unless `restoreFocus: false` (the popover's blur uses that: the focus went elsewhere on
   * purpose, e.g. another input or the page's sidebar).
   */
  close(options?: { restoreFocus?: boolean }): void
  inputProps: {
    value: string
    'aria-invalid': boolean
    'aria-label': string
    autoFocus: true
    onChange(e: ChangeEvent<HTMLInputElement>): void
    onKeyDown(e: KeyboardEvent<HTMLInputElement>): void
  }
}

/**
 * The link popover's behaviour for an editor that has the link plugin: it subscribes to the edit
 * requests (`Mod-k`, `storage.link.onEditRequest`), so `Mod-k` is claimed while it is mounted. Acts
 * on the main range on purpose (one popover, at one place).
 * @experimental Level 4 customization API; may change without a deprecation cycle.
 */
export function useLinkPopover(editor: AnyEditor): LinkPopoverApi {
  const current = useEditorState(editor, (state) => linkAt(state), sameLink)
  const selection = useEditorState(editor, (state) => state.selection)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState<unknown>(null)
  const [, reposition] = useReducer((n: number) => n + 1, 0)
  const storage = (editor.storage as unknown as { link?: LinkStorage }).link
  const commands = (editor as unknown as LinkEditor).commands

  const edit = () => {
    setValue(linkAt(editor.state)?.data.href ?? '')
    setInvalid(false)
    setEditing(true)
  }

  useEffect(() => storage?.onEditRequest(edit), [storage, editor])

  useEffect(() => {
    const root = editor.view?.root
    if (!root) return
    const update = () => setFocused(root.contains(root.ownerDocument.activeElement))
    update()
    root.addEventListener('focusin', update)
    root.addEventListener('focusout', update)
    return () => {
      root.removeEventListener('focusin', update)
      root.removeEventListener('focusout', update)
    }
  }, [editor, editor.view])

  const showPreview = !!current && focused && dismissed !== selection
  const open = editing || showPreview
  useEffect(() => {
    if (!open || typeof window === 'undefined') return
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [open])

  // Escape in the editor hides the preview (until the selection moves).
  useEffect(() => {
    const root = editor.view?.root
    if (!root || !showPreview || editing) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setDismissed(editor.state.selection)
    }
    root.addEventListener('keydown', onKey)
    return () => root.removeEventListener('keydown', onKey)
  }, [editor, editor.view, showPreview, editing])

  const back = () => editor.view?.focus()
  const close = ({ restoreFocus = true }: { restoreFocus?: boolean } = {}) => {
    setEditing(false)
    setInvalid(false)
    setDismissed(editor.state.selection)
    if (restoreFocus) back()
  }
  const remove = () => {
    commands.unsetLink()
    setEditing(false)
    back()
  }
  const submit = (): boolean => {
    const raw = value.trim()
    if (raw === '') {
      if (linkAt(editor.state)) commands.unsetLink()
      setEditing(false)
      back()
      return true
    }
    const href = /^www\./i.test(raw) ? `https://${raw}` : raw
    if (safeHref(href) === null) {
      setInvalid(true)
      return false
    }
    back()
    const ok =
      hasRange(editor.state) || linkAt(editor.state) ? commands.setLink({ href }) : commands.insertLink({ href })
    if (!ok) {
      setInvalid(true)
      return false
    }
    setEditing(false)
    setInvalid(false)
    return true
  }

  let coords: LinkPopoverApi['coords'] = null
  if (open && selection) {
    const at = current ? current.range.start : toRange(mainRange(selection)).start
    coords = editor.coordsAt(at)
  }

  return {
    open,
    editing,
    link: current,
    coords,
    value,
    invalid,
    edit,
    submit,
    remove,
    close,
    inputProps: {
      value,
      'aria-invalid': invalid,
      'aria-label': 'Link URL',
      autoFocus: true,
      onChange: (e) => {
        setValue(e.target.value)
        setInvalid(false)
      },
      onKeyDown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          submit()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
      },
    },
  }
}

const LinkPopoverContext = createContext<LinkPopoverApi | null>(null)

/**
 * The `LinkPopoverApi` provided by `LinkPopoverParts.Popup`, for replacement parts.
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export function useLinkPopoverContext(): LinkPopoverApi {
  const value = useContext(LinkPopoverContext)
  if (!value) throw new Error('@penline/link: LinkPopover parts must be rendered inside <LinkPopoverParts.Popup>')
  return value
}

/** @experimental */
export interface LinkPartProps {
  className?: string
  children?: ReactNode
}

const keepFocus = (e: MouseEvent) => e.preventDefault()

/**
 * The parts of the link popover. `Popup` renders (while open and positioned) a
 * `<div data-penline-link-popover data-editing? data-invalid?>` with `position: fixed` below the
 * link, through a portal to `document.body`: `role="dialog"` (`aria-label="Edit link"`) while editing,
 * else `role="toolbar"` (`aria-label="Link"`). When the focus leaves it while editing, the input
 * closes without taking the focus back (it went elsewhere on purpose). `Preview` is an
 * `<a target="_blank" rel="noopener noreferrer">` to the link; `EditButton` and `RemoveButton` are
 * focusable buttons that keep the editor's focus on a mouse press (their `mousedown` is prevented);
 * `Input` is the URL input (Enter applies, an empty value removes the link, Escape closes and gives
 * the focus back to the editor). Keyboard flow: in a link, `Mod-k` opens the input with its href;
 * Escape in the editor hides the preview.
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export const LinkPopoverParts = {
  Popup({ value, className, children }: LinkPartProps & { value: LinkPopoverApi }) {
    if (!value.open || !value.coords || typeof document === 'undefined') return null
    const onBlur = (e: FocusEvent<HTMLDivElement>) => {
      const next = e.relatedTarget as globalThis.Node | null
      if (value.editing && !(next && e.currentTarget.contains(next))) value.close({ restoreFocus: false })
    }
    return createPortal(
      <LinkPopoverContext.Provider value={value}>
        <div
          data-penline-link-popover=""
          role={value.editing ? 'dialog' : 'toolbar'}
          aria-label={value.editing ? 'Edit link' : 'Link'}
          {...dataAttrs({ editing: value.editing, invalid: value.invalid })}
          className={className}
          style={{ position: 'fixed', left: value.coords.left, top: value.coords.bottom }}
          onBlur={onBlur}
        >
          {children}
        </div>
      </LinkPopoverContext.Provider>,
      document.body,
    )
  },
  Preview({ className, children }: LinkPartProps) {
    const api = useLinkPopoverContext()
    const href = api.link ? safeHref(api.link.data.href) : null
    if (!href) return null
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className} onMouseDown={keepFocus}>
        {children ?? href}
      </a>
    )
  },
  EditButton({ className, children }: LinkPartProps) {
    const api = useLinkPopoverContext()
    return (
      <button type="button" className={className} onMouseDown={keepFocus} onClick={api.edit}>
        {children ?? 'Edit'}
      </button>
    )
  },
  RemoveButton({ className, children }: LinkPartProps) {
    const api = useLinkPopoverContext()
    return (
      <button type="button" className={className} onMouseDown={keepFocus} onClick={api.remove}>
        {children ?? 'Remove'}
      </button>
    )
  },
  Input({ className }: LinkPartProps) {
    const api = useLinkPopoverContext()
    return <input type="url" placeholder="https://" className={className} {...api.inputProps} />
  },
}

type PopoverParts = {
  popup: ComponentType<LinkPartProps & { value: LinkPopoverApi }>
  preview: ComponentType<LinkPartProps>
  editButton: ComponentType<LinkPartProps>
  removeButton: ComponentType<LinkPartProps>
  input: ComponentType<LinkPartProps>
}

export interface LinkPopoverProps extends ViewCustomization<PopoverParts> {
  editor: AnyEditor
}

const joinClass = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ') || undefined

/**
 * Default link popover; render it once next to `EditorContent`. While the focused editor's caret is
 * in a link it shows the link (opens in a new tab), Edit and Remove; after `Mod-k` (or Edit) it shows
 * the URL input. Stable attributes: `data-penline-link-popover`, `data-editing`, `data-invalid` on
 * the popup. `classNames.root` and `classNames.popup` both apply to the popup. Hiding the popup part
 * (`parts: { popup: false }`) renders nothing.
 */
export function LinkPopover({ editor, parts, classNames }: LinkPopoverProps) {
  const api = useLinkPopover(editor)
  const P = resolveParts<PopoverParts>(
    {
      popup: LinkPopoverParts.Popup,
      preview: LinkPopoverParts.Preview,
      editButton: LinkPopoverParts.EditButton,
      removeButton: LinkPopoverParts.RemoveButton,
      input: LinkPopoverParts.Input,
    },
    parts,
  )
  if (!P.popup) return null
  return (
    <P.popup value={api} className={joinClass(classNames?.root, classNames?.popup)}>
      {api.editing ? (
        P.input && <P.input className={classNames?.input} />
      ) : (
        <>
          {P.preview && <P.preview className={classNames?.preview} />}
          {P.editButton && <P.editButton className={classNames?.editButton} />}
          {P.removeButton && <P.removeButton className={classNames?.removeButton} />}
        </>
      )}
    </P.popup>
  )
}
