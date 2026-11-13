import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ComponentType, type MouseEvent, type ReactNode } from 'react'
import { getNode, isElement, parentPath, type EditorState, type NodeViewPropsOf, type Path } from '@penline/core'
import { NodeContent, dataAttrs, resolveParts, useEditorState, type ViewCustomization } from '@penline/react'
import type { toggle, toggleBody } from './index'

type ToggleProps = NodeViewPropsOf<typeof toggle>
type ToggleBodyProps = NodeViewPropsOf<typeof toggleBody>

/** The toggle commands a view calls (bound on the editor when the toggle plugins are registered). */
interface ToggleCommands {
  setToggleOpen?: (open: boolean, at?: Path) => boolean
}

/** @experimental Level 4 customization API; may change after M3 without a deprecation cycle. */
export interface ToggleButtonProps {
  type: 'button'
  'data-editor-ignore': ''
  'aria-label': string
  'aria-expanded': boolean
  onMouseDown(e: MouseEvent<HTMLElement>): void
  onClick(e: MouseEvent<HTMLElement>): void
}

/** @experimental Level 4 customization API; may change after M3 without a deprecation cycle. */
export interface ToggleApi {
  /** Whether the body is shown (`data.open`). */
  open: boolean
  /**
   * Opens or closes this toggle in one undo step (`setToggleOpen` at its path): closing moves the
   * carets inside its body to the summary end. False when nothing changed.
   */
  setOpen(open: boolean): boolean
  /** Props for the disclosure `<button>` (`data-editor-ignore`, `aria-expanded`, a click that flips `open`). */
  buttonProps: ToggleButtonProps
}

/**
 * The open state of a toggle node view and a way to change it. Reads the current props (the core
 * updates a container view on any change of its node). Memoized while `open`, the label and the
 * editor stay the same.
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useToggle(props: ToggleProps): ToggleApi {
  const open = props.node.data.open !== false
  const label = typeof props.options.buttonLabel === 'string' ? props.options.buttonLabel : 'Toggle'
  const { editor, getPos, updateData } = props
  const setOpen = useCallback(
    (next: boolean) => {
      const at = getPos()
      if (!at) return false
      const commands = editor.commands as unknown as ToggleCommands
      return commands.setToggleOpen ? commands.setToggleOpen(next, at) : updateData({ open: next })
    },
    [editor, getPos, updateData],
  )
  return useMemo(
    () => ({
      open,
      setOpen,
      buttonProps: {
        type: 'button',
        'data-editor-ignore': '',
        'aria-label': label,
        'aria-expanded': open,
        // Keeps the focus and the caret in the editor.
        onMouseDown: (e) => e.preventDefault(),
        onClick: (e) => {
          e.preventDefault()
          setOpen(!open)
        },
      },
    }),
    [open, label, setOpen],
  )
}

/**
 * Whether the toggle holding a body node view is open (true when the body is not in a toggle).
 * Subscribed to the editor: the body view re-renders when its toggle opens or closes. Cheap per
 * transaction: the result is reused while the doc is the same, and the body's last path is reused
 * while it still holds this body (O(depth)); only a moved body is looked up again (`getPos`).
 * @experimental Level 4 customization API; may change after M3 without a deprecation cycle.
 */
export function useToggleBodyOpen(props: ToggleBodyProps): boolean {
  const { editor, getPos } = props
  const id = props.node.id
  const cache = useRef<{ doc: EditorState['doc']; path: Path | null; open: boolean } | null>(null)
  const selector = useCallback(
    (state: EditorState): boolean => {
      const last = cache.current
      if (last && last.doc === state.doc) return last.open
      let path = last?.path ?? null
      if (!path || nodeIdAt(state, path) !== id) path = getPos()
      const parent = path && path.length >= 2 ? getNode(state.doc, parentPath(path)) : null
      const open = !(parent && isElement(parent) && parent.type === 'toggle' && parent.data.open === false)
      cache.current = { doc: state.doc, path, open }
      return open
    },
    [getPos, id],
  )
  return useEditorState(editor, selector)
}

/** The id of the element at `path` in the state's doc, or null. */
function nodeIdAt(state: EditorState, path: Path): string | null {
  try {
    const n = getNode(state.doc, path)
    return isElement(n) ? n.id : null
  } catch {
    return null
  }
}

const ToggleContext = createContext<ToggleApi | null>(null)

/**
 * The `ToggleApi` provided by `Toggle.Root`, for replacement parts.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export function useToggleContext(): ToggleApi {
  const value = useContext(ToggleContext)
  if (!value) throw new Error('@penline/toggle: Toggle parts must be rendered inside <Toggle.Root>')
  return value
}

/** @experimental */
export interface ToggleRootProps {
  value: ToggleApi
  className?: string
  children?: ReactNode
}

/** @experimental */
export interface TogglePartProps {
  className?: string
  children?: ReactNode
}

/**
 * The parts of the toggle view. `Root` is `<div data-penline-toggle data-open?>` and provides the
 * `ToggleApi`; `Gutter` is a `contenteditable="false"` `<div>` beside the content; `Button` is the
 * disclosure `<button>` (its children replace the default ▸ / ▾ glyph); `Content` holds the editable
 * summary and body. Never render `Content` inside `Gutter` or any other `contentEditable={false}` element.
 * @experimental Level 3 customization API; may change after M3 without a deprecation cycle.
 */
export const Toggle = {
  Root({ value, className, children }: ToggleRootProps) {
    return (
      <ToggleContext.Provider value={value}>
        <div data-penline-toggle="" {...dataAttrs({ open: value.open })} className={className}>
          {children}
        </div>
      </ToggleContext.Provider>
    )
  },
  Gutter({ className, children }: TogglePartProps) {
    return (
      <div contentEditable={false} suppressContentEditableWarning className={className}>
        {children}
      </div>
    )
  },
  Button({ className, children }: TogglePartProps) {
    const { open, buttonProps } = useToggleContext()
    return (
      <button {...buttonProps} className={className}>
        {children ?? (open ? '▾' : '▸')}
      </button>
    )
  },
  Content({ className }: TogglePartProps) {
    return <NodeContent className={className} />
  },
}

type ToggleParts = {
  gutter: ComponentType<TogglePartProps>
  button: ComponentType<TogglePartProps>
  content: ComponentType<TogglePartProps>
}

export type ToggleViewProps = ToggleProps & ViewCustomization<ToggleParts>

/**
 * Default React node view of `toggle`: a gutter with the disclosure button, then the summary and the
 * body. Stable attributes: `data-penline-toggle` on the root, `data-open` while open. `parts` /
 * `classNames` keys: `root`, `gutter`, `button` (rendered inside the gutter), `content`. Register
 * `ToggleBodyView` for `toggleBody` too (or use `toggleNodeViews`): it hides the body while closed.
 */
export function ToggleView({ parts, classNames, ...props }: ToggleViewProps) {
  const api = useToggle(props)
  const P = resolveParts<ToggleParts>({ gutter: Toggle.Gutter, button: Toggle.Button, content: Toggle.Content }, parts)
  return (
    <Toggle.Root value={api} className={classNames?.root}>
      {P.gutter && (
        <P.gutter className={classNames?.gutter}>{P.button && <P.button className={classNames?.button} />}</P.gutter>
      )}
      {P.content && <P.content className={classNames?.content} />}
    </Toggle.Root>
  )
}

export type ToggleBodyViewProps = ToggleBodyProps & { className?: string }

/**
 * Default React node view of `toggleBody`: `<div data-penline-toggle-body>` around the body's
 * blocks, `hidden` while its toggle is closed. The blocks stay in the DOM (and the doc).
 */
export function ToggleBodyView({ className, ...props }: ToggleBodyViewProps) {
  const open = useToggleBodyOpen(props)
  const { editor } = props
  const ref = useRef<HTMLDivElement>(null)
  // The editor may have put the caret in the body while it was still hidden (Enter at a closed
  // summary's end): WebKit then keeps typing at the next visible position. Once the body shows, the
  // same DOM range is selected again so WebKit places the caret there. `view.refreshSelection()` is
  // not enough: it keeps a DOM selection that already maps to the model selection.
  const wasOpen = useRef(open)
  useLayoutEffect(() => {
    const opened = open && !wasOpen.current
    wasOpen.current = open
    const view = editor.view
    const el = ref.current
    const selection = el?.ownerDocument.getSelection()
    if (!opened || !view || view.composing || !el || !selection || selection.rangeCount === 0) return
    if (!el.contains(selection.anchorNode) || !view.root.contains(el.ownerDocument.activeElement)) return
    const range = selection.getRangeAt(0)
    selection.removeAllRanges()
    selection.addRange(range)
  }, [open, editor])
  return (
    <div ref={ref} data-penline-toggle-body="" hidden={!open} className={className}>
      <NodeContent />
    </div>
  )
}

/** The default views of the toggle plugins, for `useEditor({ nodeViews })` (spread it to add others). */
export const toggleNodeViews = { toggle: ToggleView, toggleBody: ToggleBodyView } as const
