// @vitest-environment happy-dom
import { StrictMode, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Editor, type Path, type Selection } from '@penline/core'
import { doc, el, sel, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { blockHandle, type ActivateEvent, type BlockHandleStorage } from '../src/index'
import { BlockHandle, type BlockHandleProps } from '../src/react'

const plugins = [paragraph, blockHandle] as const
const content = doc(el('paragraph', txt('Alpha')), el('paragraph', txt('Beta')), el('paragraph', txt('Gamma')))

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
})

type Box = { left: number; top: number; width: number; height: number }
const rect = (b: Box) =>
  ({ x: b.left, y: b.top, left: b.left, top: b.top, width: b.width, height: b.height, right: b.left + b.width, bottom: b.top + b.height, toJSON: () => ({}) }) as DOMRect
const BOXES: [Path, Box][] = [
  [[0], { left: 50, top: 0, width: 200, height: 20 }],
  [[1], { left: 50, top: 30, width: 200, height: 20 }],
  [[2], { left: 50, top: 60, width: 200, height: 20 }],
]

function setup(selection?: Selection, props: Omit<BlockHandleProps, 'editor'> = {}, extra?: ReactNode) {
  let editor!: Editor<typeof plugins>
  function Harness() {
    const e = useEditor({ plugins, content, selection })
    editor = e
    return (
      <>
        <EditorContent editor={e} data-testid="content" />
        <BlockHandle editor={e} {...props} />
        {extra}
      </>
    )
  }
  const utils = render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  const root = utils.getByTestId('content')
  root.getBoundingClientRect = () => rect({ left: 50, top: 0, width: 200, height: 80 })
  for (const [path, b] of BOXES) editor.view!.renderer.elementAt(path)!.getBoundingClientRect = () => rect(b)
  vi.spyOn(editor, 'coordsAt').mockImplementation((point) => {
    const box = BOXES.find(([p]) => p[0] === point.path[0])![1]
    return { left: box.left, top: box.top + 2, bottom: box.top + 18 }
  })
  const storage = (editor.storage as unknown as { blockHandle: BlockHandleStorage }).blockHandle
  return {
    editor: () => editor,
    root,
    storage,
    handle: () => document.body.querySelector('[data-penline-block-handle]') as HTMLElement | null,
    indicator: () => document.body.querySelector('[data-penline-drop-indicator]') as HTMLElement | null,
    ghost: () => document.body.querySelector('[data-penline-drag-ghost]') as HTMLElement | null,
    texts: () => editor.state.doc.children.map((b) => (b as unknown as { children: { text: string }[] }).children[0]!.text).join(','),
  }
}
const pointer = (type: string, x: number, y: number) =>
  act(() => {
    document.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }))
  })

describe('BlockHandle', () => {
  it('shows nothing until a block is hovered, then a handle at its first line', () => {
    const t = setup()
    expect(t.handle()).toBeNull()
    pointer('pointermove', 100, 35)
    const h = t.handle()!
    expect(h).not.toBeNull()
    expect(h.tagName).toBe('BUTTON')
    expect(h.getAttribute('aria-label')).toBe('Drag or open actions for paragraph')
    expect(h.style.position).toBe('fixed')
    expect(h.style.left).toBe('50px')
    expect(h.style.top).toBe('32px')
    expect(h.style.height).toBe('16px')
    expect(h.querySelector('[data-part="icon"]')).not.toBeNull()
    pointer('pointermove', 500, 35)
    expect(t.handle()).toBeNull()
    expect(errors).not.toHaveBeenCalled()
  })

  it('follows the caret when the editor has the focus', () => {
    const t = setup(sel([2, 0], 1))
    act(() => t.editor().view!.focus())
    expect(t.handle()!.style.top).toBe('62px')
  })

  it('a keyboard activation (click without a pointer) calls the listeners with the handle rect', () => {
    const t = setup()
    const events: ActivateEvent[] = []
    t.storage.onActivate((e) => events.push(e))
    pointer('pointermove', 100, 5)
    const h = t.handle()!
    h.getBoundingClientRect = () => rect({ left: 30, top: 2, width: 16, height: 16 })
    act(() => fireEvent.click(h))
    expect(events).toHaveLength(1)
    expect(events[0]!.source).toBe('keyboard')
    expect(events[0]!.block.path).toEqual([0])
    expect(events[0]!.anchor?.left).toBe(30)
  })

  it('a pointer press and release activates once (source pointer)', () => {
    const t = setup()
    const events: ActivateEvent[] = []
    t.storage.onActivate((e) => events.push(e))
    pointer('pointermove', 100, 35)
    const h = t.handle()!
    act(() => {
      fireEvent.pointerDown(h, { button: 0, clientX: 40, clientY: 40 })
    })
    pointer('pointerup', 40, 40)
    act(() => {
      fireEvent.click(h, { detail: 1 })
    })
    expect(events.map((e) => [e.source, e.block.path])).toEqual([['pointer', [1]]])
  })

  it('without listeners, activation selects the block and gives the editor the focus', () => {
    const t = setup(sel([0, 0], 0))
    pointer('pointermove', 100, 65)
    act(() => fireEvent.click(t.handle()!))
    expect(t.editor().state.selection).toEqual(sel([2, 0], 0, [2, 0], 5))
    expect(document.activeElement).toBe(t.root)
  })

  it('never takes the focus on a press (mousedown is prevented)', () => {
    const t = setup(sel([0, 0], 0))
    act(() => t.editor().view!.focus())
    pointer('pointermove', 100, 35)
    const notPrevented = fireEvent.mouseDown(t.handle()!)
    expect(notPrevented).toBe(false)
    expect(document.activeElement).toBe(t.root)
  })

  it('draws the drop indicator and a ghost during a drag; the drop moves the block', () => {
    const t = setup(sel([0, 0], 0))
    pointer('pointermove', 100, 5)
    act(() => {
      fireEvent.pointerDown(t.handle()!, { button: 0, clientX: 40, clientY: 10 })
    })
    pointer('pointermove', 40, 70)
    const line = t.indicator()!
    expect(line).not.toBeNull()
    expect(line.style.top).toBe('80px')
    expect(line.style.left).toBe('50px')
    expect(line.style.width).toBe('200px')
    expect(t.handle()!.hasAttribute('data-dragging')).toBe(true)
    const ghost = t.ghost()!
    expect(ghost.textContent).toBe('Alpha')
    expect(ghost.style.left).toBe('40px')
    expect(ghost.style.top).toBe('70px')
    pointer('pointerup', 40, 70)
    expect(t.indicator()).toBeNull()
    expect(t.ghost()).toBeNull()
    expect(t.texts()).toBe('Beta,Gamma,Alpha')
  })

  it('Escape on the focused handle gives the focus back to the editor', () => {
    const t = setup(sel([0, 0], 0))
    pointer('pointermove', 100, 5)
    act(() => t.handle()!.focus())
    expect(document.activeElement).toBe(t.handle())
    act(() => {
      fireEvent.keyDown(t.handle()!, { key: 'Escape' })
    })
    expect(document.activeElement).toBe(t.root)
  })

  it('classNames and a hidden part', () => {
    const t = setup(undefined, { classNames: { root: 'r', handle: 'h' }, parts: { icon: false } })
    pointer('pointermove', 100, 5)
    expect(t.handle()!.className).toBe('r h')
    expect(t.handle()!.querySelector('[data-part="icon"]')).toBeNull()
  })

  it('parts: { handle: false } renders no handle; a custom ghost via renderGhost', () => {
    const t = setup(sel([0, 0], 0), { parts: { handle: false }, renderGhost: (blocks) => `moving ${blocks.length}` })
    pointer('pointermove', 100, 5)
    expect(t.handle()).toBeNull()
    const id = (t.editor().state.doc.children[0] as { id: string }).id
    act(() => t.storage.beginPointer({ id, path: [0] }, { clientX: 40, clientY: 10 }))
    pointer('pointermove', 40, 70)
    expect(t.ghost()!.textContent).toBe('moving 1')
    pointer('pointerup', 40, 70)
  })
})

describe('BlockHandle keyboard access', () => {
  it('renders in a layer right after the editor root', () => {
    const t = setup()
    pointer('pointermove', 100, 5)
    const layer = t.handle()!.closest('[data-penline-block-handle-layer]')!
    expect(layer.previousElementSibling).toBe(t.root)
    expect(layer.querySelector('[data-penline-block-handle-status]')!.getAttribute('aria-live')).toBe('polite')
  })

  it('aria-haspopup="menu" only while an activation listener is registered', () => {
    const t = setup()
    pointer('pointermove', 100, 5)
    expect(t.handle()!.hasAttribute('aria-haspopup')).toBe(false)
    let off = () => {}
    act(() => {
      off = t.storage.onActivate(() => {})
    })
    expect(t.handle()!.getAttribute('aria-haspopup')).toBe('menu')
    act(() => off())
    expect(t.handle()!.hasAttribute('aria-haspopup')).toBe(false)
  })

  it('Alt-F10 focuses the caret block’s handle; ArrowDown moves it, announced; Escape goes back', () => {
    const t = setup(sel([0, 0], 1))
    act(() => t.editor().view!.focus())
    act(() => {
      fireEvent.keyDown(t.root, { key: 'F10', altKey: true })
    })
    const h = t.handle()!
    expect(document.activeElement).toBe(h)
    act(() => {
      fireEvent.keyDown(h, { key: 'ArrowDown' })
    })
    expect(t.texts()).toBe('Beta,Alpha,Gamma')
    expect(document.querySelector('[data-penline-block-handle-status]')!.textContent).toBe('Paragraph moved down')
    expect(document.activeElement).toBe(t.handle())
    act(() => {
      fireEvent.keyDown(t.handle()!, { key: 'Escape' })
    })
    expect(document.activeElement).toBe(t.root)
  })

  it('takes an aria-label function of the block type', () => {
    const t = setup(undefined, { ariaLabel: ({ type, label }) => `${type}/${label}` })
    pointer('pointermove', 100, 5)
    expect(t.handle()!.getAttribute('aria-label')).toBe('paragraph/paragraph')
  })
})

describe('BlockHandle focus requests (round 2)', () => {
  it('the layer is display: contents', () => {
    const t = setup()
    const layer = document.querySelector('[data-penline-block-handle-layer]') as HTMLElement
    expect(layer.style.display).toBe('contents')
    void t
  })

  it('a focus request no handle can honour returns false, and a later hover never steals the focus', () => {
    const t = setup(sel([0, 0], 1))
    act(() => t.editor().view!.focus())
    // The caret block is not laid out: no handle can render for it.
    const dom = t.editor().view!.renderer.elementAt([0])!
    const real = dom.getBoundingClientRect
    dom.getBoundingClientRect = () => rect({ left: 0, top: 0, width: 0, height: 0 })
    let ok = true
    act(() => {
      ok = t.storage.focusHandle()
    })
    expect(ok).toBe(false)
    expect(document.activeElement).toBe(t.root)
    dom.getBoundingClientRect = real
    pointer('pointermove', 100, 35)
    expect(t.handle()).not.toBeNull()
    pointer('pointermove', 100, 5)
    expect(document.activeElement).toBe(t.root)
  })
})
