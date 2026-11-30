import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { getNode, isElement, nodeText, type AnyPlugin, type DeepReadonly, type Editor, type ElementNode } from '@penline/core'
import { editableTextEntries } from '@penline/core/internal'
import { dataAttrs, resolveParts, useEditorState, type ViewCustomization } from '@penline/react'
import {
  blockLabel,
  HANDLE_ATTR,
  targetLine,
  type BlockHandleState,
  type BlockHandleStorage,
  type BlockRef,
  type DragState,
  type IndicatorLine,
  type KeyboardMoveEvent,
} from './index'

type AnyEditor = Editor<readonly AnyPlugin[]>

/** The attribute of the drop indicator. */
export const INDICATOR_ATTR = 'data-penline-drop-indicator'
/** The attribute of the drag ghost. */
export const GHOST_ATTR = 'data-penline-drag-ghost'
/** The attribute of the container the parts are rendered in, right after the editor root. */
export const LAYER_ATTR = 'data-penline-block-handle-layer'
/** The attribute of the live region announcing keyboard moves. */
export const STATUS_ATTR = 'data-penline-block-handle-status'

const storageOf = (editor: AnyEditor) => (editor.storage as unknown as { blockHandle?: BlockHandleStorage }).blockHandle

const EMPTY: BlockHandleState = { hover: null, dragging: null, via: null, popup: false }
const noop = () => () => {}

/** Where the handle goes: the block's left edge and its first line (viewport coordinates). */
export interface BlockHandleCoords {
  left: number
  top: number
  height: number
}

function nodeOf(editor: AnyEditor, block: BlockRef): DeepReadonly<ElementNode> | null {
  try {
    const n = getNode(editor.state.doc, block.path)
    return isElement(n) ? (n as DeepReadonly<ElementNode>) : null
  } catch {
    return null
  }
}

function coordsOf(editor: AnyEditor, block: BlockRef): BlockHandleCoords | null {
  const view = editor.view
  const dom = view?.renderer.elementAt(block.path)
  if (!view || !dom) return null
  const r = dom.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  const node = nodeOf(editor, block)
  if (node) {
    for (const [, rel] of editableTextEntries(node, editor.registry)) {
      const line = editor.coordsAt({ path: [...block.path, ...rel], offset: 0 })
      if (line && line.bottom > line.top) return { left: r.left, top: line.top, height: line.bottom - line.top }
      break
    }
  }
  return { left: r.left, top: r.top, height: Math.min(r.height, 24) }
}

/** The handle's accessible name: a fixed string, or one per block. */
export type BlockHandleLabel = string | ((block: { type: string; label: string }) => string)

const defaultLabel = ({ label }: { label: string }) => `Drag or open actions for ${label}`

/** The default announcement of a keyboard move: `Paragraph moved up`, `3 blocks moved down`. */
export function defaultMoveMessage(event: KeyboardMoveEvent): string {
  if (event.blocks.length !== 1) return `${event.blocks.length} blocks moved ${event.dir}`
  const label = blockLabel(event.types[0] ?? 'block')
  return `${label.charAt(0).toUpperCase()}${label.slice(1)} moved ${event.dir}`
}

/** @experimental Level 4 customization API; may change without a deprecation cycle. */
export interface BlockHandleApi {
  /** The block the handle is shown for (`storage.getState().hover`); null when hidden. */
  block: BlockRef | null
  /** The drag in progress, or null. */
  dragging: DragState | null
  /** Where the handle goes; null while hidden or not laid out. */
  coords: BlockHandleCoords | null
  /** The drop indicator line during a drag over a valid target; null otherwise. */
  indicator: IndicatorLine | null
  /** The pointer during a drag (for a ghost); null otherwise. */
  pointer: { x: number; y: number } | null
  /** The last keyboard move's announcement (for the live region); empty before any. */
  announcement: string
  /** Activates the handle (`storage.activate`) with the handle's rect as anchor, when shown. */
  activate(source: 'pointer' | 'keyboard', anchor?: DOMRect | null): void
  /**
   * Props of the handle button: `data-penline-block-handle` (`data-dragging` during a drag),
   * `aria-label` (per block), `aria-haspopup="menu"` while an activation listener is registered,
   * `type="button"`, and a `ref` (the hook focuses it on `storage.focusHandle()`, `Alt-F10` by
   * default). `pointerdown` starts a press (`storage.beginPointer`: a drag past the threshold, else an
   * activation on release), `mousedown` is prevented (the editor keeps the focus), a click without a
   * pointer (Enter, Space, assistive tech) activates with `source: 'keyboard'`, ArrowUp / ArrowDown
   * move the block (`storage.moveHandleBlock`, announced), and Escape gives the focus back to the editor.
   */
  handleProps: {
    ref(el: HTMLElement | null): void
    type: 'button'
    'aria-label': string
    'aria-haspopup'?: 'menu'
    [HANDLE_ATTR]: ''
    'data-dragging'?: ''
    onPointerDown(e: PointerEvent<HTMLElement>): void
    onMouseDown(e: MouseEvent<HTMLElement>): void
    onClick(e: MouseEvent<HTMLElement>): void
    onKeyDown(e: KeyboardEvent<HTMLElement>): void
  }
}

/**
 * The block handle's behaviour for an editor that has the block handle plugin: its state (through
 * `useSyncExternalStore` on the plugin's storage), where the handle and the drop indicator go, and
 * the handle's props. Re-renders on state changes, doc changes, drag moves, and while shown on any
 * scroll or window resize (the positions follow).
 * @experimental Level 4 customization API; may change without a deprecation cycle.
 */
export function useBlockHandle(
  editor: AnyEditor,
  { ariaLabel = defaultLabel, moveMessage = defaultMoveMessage }: { ariaLabel?: BlockHandleLabel; moveMessage?: (event: KeyboardMoveEvent) => string } = {},
): BlockHandleApi {
  const storage = storageOf(editor)
  const state = useSyncExternalStore(storage?.subscribe ?? noop, storage?.getState ?? (() => EMPTY), () => EMPTY)
  useEditorState(editor, (s) => s.doc)
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const handleEl = useRef<HTMLElement | null>(null)
  const message = useRef(moveMessage)
  message.current = moveMessage
  const { dragging, hover: block } = state

  useEffect(() => storage?.onDragMove((p) => setPointer(p)), [storage])
  useEffect(() => storage?.onKeyboardMove((e) => setAnnouncement(message.current(e))), [storage])
  // The request is honoured now or never: the handle renders synchronously for the shown block, and a
  // request it cannot honour (no layout, no layer) leaves nothing pending that a later hover could act on.
  useEffect(
    () =>
      storage?.onFocusRequest(() => {
        flushSync(rerender)
        const el = handleEl.current
        if (!el || !el.isConnected) return false
        el.focus()
        return el.ownerDocument.activeElement === el
      }),
    [storage],
  )
  useEffect(() => {
    if (!dragging) setPointer(null)
  }, [dragging])
  const shown = !!block || !!dragging
  useEffect(() => {
    if (!shown || typeof window === 'undefined') return
    window.addEventListener('scroll', rerender, true)
    window.addEventListener('resize', rerender)
    return () => {
      window.removeEventListener('scroll', rerender, true)
      window.removeEventListener('resize', rerender)
    }
  }, [shown])
  const ref = useCallback((el: HTMLElement | null) => {
    handleEl.current = el
  }, [])

  const coords = block ? coordsOf(editor, block) : null
  const view = editor.view
  const indicator = dragging?.target && view ? targetLine(view, dragging.target) : null
  const node = block ? nodeOf(editor, block) : null
  const type = node?.type ?? 'block'
  const label = typeof ariaLabel === 'function' ? ariaLabel({ type, label: blockLabel(type) }) : ariaLabel
  const activate = (source: 'pointer' | 'keyboard', anchor: DOMRect | null = null) => {
    if (block) storage?.activate(block, { source, anchor })
  }
  return {
    block,
    dragging,
    coords,
    indicator,
    pointer: dragging ? pointer : null,
    announcement,
    activate,
    handleProps: {
      ref,
      type: 'button',
      'aria-label': label,
      ...(state.popup ? { 'aria-haspopup': 'menu' as const } : {}),
      [HANDLE_ATTR]: '',
      ...dataAttrs({ dragging: !!dragging }),
      onPointerDown: (e) => {
        if (e.button !== 0 || !block) return
        e.preventDefault()
        const el = e.currentTarget
        storage?.beginPointer(
          block,
          { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, target: el },
          { anchor: () => el.getBoundingClientRect() },
        )
      },
      onMouseDown: (e) => e.preventDefault(),
      onClick: (e) => {
        // A pointer click was handled on release (`beginPointer`); a click without one is the keyboard's.
        if (e.detail !== 0) return
        e.preventDefault()
        activate('keyboard', e.currentTarget.getBoundingClientRect())
      },
      onKeyDown: (e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          editor.view?.focus()
        } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault()
          const el = e.currentTarget
          if (block) storage?.moveHandleBlock(block, e.key === 'ArrowUp' ? 'up' : 'down')
          // Writing the moved selection into the DOM can give the editor the focus (Chromium): keep it here.
          if (el.isConnected && el.ownerDocument.activeElement !== el) el.focus()
        }
      },
    },
  }
}

/**
 * The container the parts render in: a `<div data-penline-block-handle-layer>` inserted right after
 * the editor root (so the handle comes next to the editor in the tab order), removed on unmount.
 * Null until the editor is mounted.
 */
function useLayer(editor: AnyEditor): HTMLElement | null {
  const root = editor.view?.root ?? null
  const [layer, setLayer] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!root || !root.parentNode) return
    const el = root.ownerDocument.createElement('div')
    el.setAttribute(LAYER_ATTR, '')
    // Never a box of its own: no effect on the parent's flex or grid gaps.
    el.style.display = 'contents'
    root.after(el)
    setLayer(el)
    return () => {
      el.remove()
      setLayer(null)
    }
  }, [root])
  return layer && layer.isConnected ? layer : null
}

const BlockHandleContext = createContext<BlockHandleApi | null>(null)
const LayerContext = createContext<HTMLElement | null>(null)

/**
 * The `BlockHandleApi` provided by `BlockHandleParts.Handle`, for replacement parts.
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export function useBlockHandleContext(): BlockHandleApi {
  const value = useContext(BlockHandleContext)
  if (!value) throw new Error('@penline/block-handle: BlockHandle parts must be rendered inside <BlockHandleParts.Handle>')
  return value
}

/** @experimental */
export interface BlockHandlePartProps {
  className?: string
  children?: ReactNode
}

/** Renders into the layer after the editor root (`document.body` outside `BlockHandle`). */
function usePortal() {
  const layer = useContext(LayerContext)
  return (node: ReactNode) => {
    if (typeof document === 'undefined') return null
    return createPortal(node, layer ?? document.body)
  }
}

/**
 * The parts of the block handle, each rendered with `position: fixed` in the
 * `<div data-penline-block-handle-layer>` that `BlockHandle` inserts right after the editor root.
 * `Handle` is the `<button data-penline-block-handle>` (while shown) at the block's left edge and
 * first line (`left`, `top`, `height`; `transform: translateX(-100%)` puts it left of the block),
 * providing the `BlockHandleApi` to its children; `Icon` is a `<span data-part="icon" aria-hidden>`
 * (default glyph `⋮⋮`); `Indicator` is the `<div data-penline-drop-indicator>` line (`left`, `top`,
 * `width`) during a drag over a valid target; `Ghost` is the `<div data-penline-drag-ghost>` at the
 * pointer during a drag (`pointer-events: none`).
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export const BlockHandleParts = {
  Handle({ value, className, children }: BlockHandlePartProps & { value: BlockHandleApi }) {
    const portal = usePortal()
    if (!value.coords) return null
    const style: CSSProperties = {
      position: 'fixed',
      left: value.coords.left,
      top: value.coords.top,
      height: value.coords.height,
      transform: 'translateX(-100%)',
    }
    return portal(
      <BlockHandleContext.Provider value={value}>
        <button {...value.handleProps} className={className} style={style}>
          {children}
        </button>
      </BlockHandleContext.Provider>,
    )
  },
  Icon({ className, children }: BlockHandlePartProps) {
    return (
      <span data-part="icon" aria-hidden="true" className={className}>
        {children ?? '⋮⋮'}
      </span>
    )
  },
  Indicator({ value, className, children }: BlockHandlePartProps & { value: BlockHandleApi }) {
    const portal = usePortal()
    if (!value.indicator) return null
    const { left, top, width } = value.indicator
    return portal(
      <div {...{ [INDICATOR_ATTR]: '' }} aria-hidden="true" className={className} style={{ position: 'fixed', left, top, width, pointerEvents: 'none' }}>
        {children}
      </div>,
    )
  },
  Ghost({ value, className, children }: BlockHandlePartProps & { value: BlockHandleApi }) {
    const portal = usePortal()
    if (!value.dragging || !value.pointer) return null
    return portal(
      <div
        {...{ [GHOST_ATTR]: '' }}
        aria-hidden="true"
        className={className}
        style={{ position: 'fixed', left: value.pointer.x, top: value.pointer.y, pointerEvents: 'none' }}
      >
        {children}
      </div>,
    )
  },
}

type Parts = {
  handle: ComponentType<BlockHandlePartProps & { value: BlockHandleApi }>
  icon: ComponentType<BlockHandlePartProps>
  indicator: ComponentType<BlockHandlePartProps & { value: BlockHandleApi }>
  ghost: ComponentType<BlockHandlePartProps & { value: BlockHandleApi }>
}

export interface BlockHandleProps extends ViewCustomization<Parts> {
  editor: AnyEditor
  /** The handle's accessible name, or a function of the block's type. Default `Drag or open actions for <type>` (`bullet list`, `paragraph`…). */
  ariaLabel?: BlockHandleLabel
  /** The announcement of a keyboard move. Default `defaultMoveMessage` (`Paragraph moved up`). */
  moveMessage?: (event: KeyboardMoveEvent) => string
  /** The ghost's content. Default: the text of the first dragged block (80 characters at most), and `+N` for the others. */
  renderGhost?: (blocks: DeepReadonly<ElementNode>[], editor: AnyEditor) => ReactNode
}

const joinClass = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ') || undefined

function draggedNodes(editor: AnyEditor, dragging: DragState): DeepReadonly<ElementNode>[] {
  const out: DeepReadonly<ElementNode>[] = []
  for (const b of dragging.blocks) {
    const n = nodeOf(editor, b)
    if (n) out.push(n)
  }
  return out
}

function defaultGhost(blocks: DeepReadonly<ElementNode>[], editor: AnyEditor): ReactNode {
  const first = blocks[0]
  if (!first) return null
  const text = nodeText(first, editor.registry)
  const short = text.length > 80 ? `${text.slice(0, 79)}…` : text
  return blocks.length > 1 ? `${short} +${blocks.length - 1}` : short
}

const visuallyHidden: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

/**
 * Default block handle; render it once next to `EditorContent`. Shows a handle beside the hovered
 * block (or the caret's, while the editor has the focus), hidden while typing; drag it to move the
 * block (a drop indicator shows where it lands, a ghost follows the pointer; Escape cancels), click
 * it (or press Enter / Space on it) to activate it. `Alt-F10` (the `focusKey` option) focuses it;
 * ArrowUp / ArrowDown on it move the block, Escape goes back to the editor. Everything renders in a
 * `<div data-penline-block-handle-layer>` right after the editor root, with a visually hidden live
 * region (`data-penline-block-handle-status`, `role="status"`) announcing keyboard moves. Stable
 * attributes: `data-penline-block-handle` (`data-dragging`), `data-part="icon"`,
 * `data-penline-drop-indicator`, `data-penline-drag-ghost`. `parts` / `classNames` keys: `handle`
 * (`classNames.root` too), `icon`, `indicator`, `ghost`.
 */
export function BlockHandle({ editor, ariaLabel, moveMessage, renderGhost = defaultGhost, parts, classNames }: BlockHandleProps) {
  const api = useBlockHandle(editor, { ariaLabel, moveMessage })
  const layer = useLayer(editor)
  const P = resolveParts<Parts>(
    {
      handle: BlockHandleParts.Handle,
      icon: BlockHandleParts.Icon,
      indicator: BlockHandleParts.Indicator,
      ghost: BlockHandleParts.Ghost,
    },
    parts,
  )
  if (!layer) return null
  return (
    <LayerContext.Provider value={layer}>
      {P.handle && (
        <P.handle value={api} className={joinClass(classNames?.root, classNames?.handle)}>
          {P.icon && <P.icon className={classNames?.icon} />}
        </P.handle>
      )}
      {P.indicator && <P.indicator value={api} className={classNames?.indicator} />}
      {P.ghost && api.dragging && (
        <P.ghost value={api} className={classNames?.ghost}>
          {renderGhost(draggedNodes(editor, api.dragging), editor)}
        </P.ghost>
      )}
      {createPortal(
        <div {...{ [STATUS_ATTR]: '' }} role="status" aria-live="polite" style={visuallyHidden}>
          {api.announcement}
        </div>,
        layer,
      )}
    </LayerContext.Provider>
  )
}
