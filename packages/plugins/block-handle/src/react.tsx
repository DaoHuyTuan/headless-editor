import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { getNode, isElement, nodeText, type AnyPlugin, type DeepReadonly, type Editor, type ElementNode } from '@penline/core'
import { editableTextEntries } from '@penline/core/internal'
import { dataAttrs, resolveParts, useEditorState, usePluginState, type ViewCustomization } from '@penline/react'
import {
  blockHandle,
  HANDLE_ATTR,
  targetLine,
  type BlockHandleState,
  type BlockHandleStorage,
  type BlockRef,
  type DragState,
  type IndicatorLine,
} from './index'

type AnyEditor = Editor<readonly AnyPlugin[]>

/** The attribute of the drop indicator. */
export const INDICATOR_ATTR = 'data-penline-drop-indicator'
/** The attribute of the drag ghost. */
export const GHOST_ATTR = 'data-penline-drag-ghost'

const storageOf = (editor: AnyEditor) => (editor.storage as unknown as { blockHandle?: BlockHandleStorage }).blockHandle

/** Where the handle goes: the block's left edge and its first line (viewport coordinates). */
export interface BlockHandleCoords {
  left: number
  top: number
  height: number
}

function coordsOf(editor: AnyEditor, block: BlockRef): BlockHandleCoords | null {
  const view = editor.view
  const dom = view?.renderer.elementAt(block.path)
  if (!view || !dom) return null
  const r = dom.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  let node: DeepReadonly<ElementNode> | null = null
  try {
    const n = getNode(editor.state.doc, block.path)
    node = isElement(n) ? (n as DeepReadonly<ElementNode>) : null
  } catch {
    node = null
  }
  if (node) {
    for (const [, rel] of editableTextEntries(node, editor.registry)) {
      const line = editor.coordsAt({ path: [...block.path, ...rel], offset: 0 })
      if (line && line.bottom > line.top) return { left: r.left, top: line.top, height: line.bottom - line.top }
      break
    }
  }
  return { left: r.left, top: r.top, height: Math.min(r.height, 24) }
}

/** @experimental Level 4 customization API; may change without a deprecation cycle. */
export interface BlockHandleApi {
  /** The block the handle is shown for (the plugin state's `hover`); null when hidden. */
  block: BlockRef | null
  /** The drag in progress, or null. */
  dragging: DragState | null
  /** Where the handle goes; null while hidden or not laid out. */
  coords: BlockHandleCoords | null
  /** The drop indicator line during a drag over a valid target; null otherwise. */
  indicator: IndicatorLine | null
  /** The pointer during a drag (for a ghost); null otherwise. */
  pointer: { x: number; y: number } | null
  /** Activates the handle (`storage.activate`) with the handle's rect as anchor, when shown. */
  activate(source: 'pointer' | 'keyboard', anchor?: DOMRect | null): void
  /**
   * Props of the handle button: `data-penline-block-handle` (`data-dragging` during a drag),
   * `aria-label`, `type="button"`; `pointerdown` starts a press (`storage.beginPointer`: a drag past the
   * threshold, else an activation on release), `mousedown` is prevented (the editor keeps the focus),
   * a click without a pointer (Enter, Space, assistive tech) activates with `source: 'keyboard'`, and
   * Escape gives the focus back to the editor.
   */
  handleProps: {
    type: 'button'
    'aria-label': string
    [HANDLE_ATTR]: ''
    'data-dragging'?: ''
    onPointerDown(e: PointerEvent<HTMLElement>): void
    onMouseDown(e: MouseEvent<HTMLElement>): void
    onClick(e: MouseEvent<HTMLElement>): void
    onKeyDown(e: KeyboardEvent<HTMLElement>): void
  }
}

/**
 * The block handle's behaviour for an editor that has the block handle plugin: its state, where the
 * handle and the drop indicator go, and the handle's props. Re-renders on the plugin state, doc
 * changes, drag moves, and while shown on any scroll or window resize (the positions follow).
 * @experimental Level 4 customization API; may change without a deprecation cycle.
 */
export function useBlockHandle(editor: AnyEditor, { ariaLabel = 'Drag to move, click for actions' }: { ariaLabel?: string } = {}): BlockHandleApi {
  const state = usePluginState(editor, blockHandle) as BlockHandleState
  useEditorState(editor, (s) => s.doc)
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const [, reposition] = useReducer((n: number) => n + 1, 0)
  const storage = storageOf(editor)
  const dragging = state?.dragging ?? null
  const block = state?.hover ?? null

  useEffect(() => storage?.onDragMove((p) => setPointer(p)), [storage])
  useEffect(() => {
    if (!dragging) setPointer(null)
  }, [dragging])
  const shown = !!block || !!dragging
  useEffect(() => {
    if (!shown || typeof window === 'undefined') return
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [shown])

  const coords = block ? coordsOf(editor, block) : null
  const view = editor.view
  const indicator = dragging?.target && view ? targetLine(view, dragging.target) : null
  const activate = (source: 'pointer' | 'keyboard', anchor: DOMRect | null = null) => {
    if (block) storage?.activate(block, { source, anchor })
  }
  return {
    block,
    dragging,
    coords,
    indicator,
    pointer: dragging ? pointer : null,
    activate,
    handleProps: {
      type: 'button',
      'aria-label': ariaLabel,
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
        if (e.key !== 'Escape') return
        e.preventDefault()
        editor.view?.focus()
      },
    },
  }
}

const BlockHandleContext = createContext<BlockHandleApi | null>(null)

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

const portal = (node: ReactNode) => (typeof document === 'undefined' ? null : createPortal(node, document.body))

/**
 * The parts of the block handle, each rendered through a portal to `document.body` with
 * `position: fixed`. `Handle` is the `<button data-penline-block-handle>` (while shown) at the
 * block's left edge and first line (`left`, `top`, `height`; `transform: translateX(-100%)` puts it
 * left of the block), providing the `BlockHandleApi` to its children; `Icon` is a
 * `<span data-part="icon" aria-hidden>` (default glyph `⋮⋮`); `Indicator` is the
 * `<div data-penline-drop-indicator>` line (`left`, `top`, `width`) during a drag over a valid
 * target; `Ghost` is the `<div data-penline-drag-ghost>` at the pointer during a drag
 * (`pointer-events: none`).
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export const BlockHandleParts = {
  Handle({ value, className, children }: BlockHandlePartProps & { value: BlockHandleApi }) {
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
    if (!value.indicator) return null
    const { left, top, width } = value.indicator
    return portal(
      <div {...{ [INDICATOR_ATTR]: '' }} aria-hidden="true" className={className} style={{ position: 'fixed', left, top, width, pointerEvents: 'none' }}>
        {children}
      </div>,
    )
  },
  Ghost({ value, className, children }: BlockHandlePartProps & { value: BlockHandleApi }) {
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
  /** The handle's accessible name. Default `'Drag to move, click for actions'`. */
  ariaLabel?: string
  /** The ghost's content. Default: the text of the first dragged block (80 characters at most), and `+N` for the others. */
  renderGhost?: (blocks: DeepReadonly<ElementNode>[], editor: AnyEditor) => ReactNode
}

const joinClass = (...names: (string | undefined)[]) => names.filter(Boolean).join(' ') || undefined

function draggedNodes(editor: AnyEditor, dragging: DragState): DeepReadonly<ElementNode>[] {
  const out: DeepReadonly<ElementNode>[] = []
  for (const b of dragging.blocks) {
    try {
      const n = getNode(editor.state.doc, b.path)
      if (isElement(n)) out.push(n as DeepReadonly<ElementNode>)
    } catch {
      // Gone: left out.
    }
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

/**
 * Default block handle; render it once next to `EditorContent`. Shows a handle beside the hovered
 * block (or the caret's, while the editor has the focus), hidden while typing; drag it to move the
 * block (a drop indicator shows where it lands, a ghost follows the pointer; Escape cancels), click
 * it (or press Enter / Space on it) to activate it. Stable attributes: `data-penline-block-handle`
 * (`data-dragging`), `data-part="icon"`, `data-penline-drop-indicator`, `data-penline-drag-ghost`.
 * `parts` / `classNames` keys: `handle` (`classNames.root` too), `icon`, `indicator`, `ghost`.
 */
export function BlockHandle({ editor, ariaLabel, renderGhost = defaultGhost, parts, classNames }: BlockHandleProps) {
  const api = useBlockHandle(editor, { ariaLabel })
  const P = resolveParts<Parts>(
    {
      handle: BlockHandleParts.Handle,
      icon: BlockHandleParts.Icon,
      indicator: BlockHandleParts.Indicator,
      ghost: BlockHandleParts.Ghost,
    },
    parts,
  )
  return (
    <>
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
    </>
  )
}
