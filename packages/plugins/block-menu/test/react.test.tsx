// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Editor, type Path, type Selection } from '@penline/core'
import { doc, el, sel, txt } from '@penline/core/testing'
import { blockHandle, type BlockHandleStorage } from '@penline/block-handle'
import { BlockHandle } from '@penline/block-handle/react'
import { blockquote } from '@penline/blockquote'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { blockMenu, type BlockMenuStorage } from '../src/index'
import { BlockMenu, type BlockMenuProps } from '../src/react'

const plugins = [paragraph, blockquote, blockHandle, blockMenu] as const
const content = doc(el('paragraph', txt('Alpha')), el('paragraph', txt('Beta')), el('paragraph', txt('Gamma')))

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
})
afterEach(() => {
  cleanup()
  expect(errors).not.toHaveBeenCalled()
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

function setup(selection?: Selection, props: Omit<BlockMenuProps, 'editor'> = {}) {
  let editor!: Editor<typeof plugins>
  function Harness() {
    const e = useEditor({ plugins, content, selection })
    editor = e
    return (
      <>
        <EditorContent editor={e} data-testid="content" />
        <BlockHandle editor={e} />
        <BlockMenu editor={e} {...props} />
        <button data-testid="outside">outside</button>
      </>
    )
  }
  const utils = render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  const root = utils.getByTestId('content')
  const layout = () => {
    root.getBoundingClientRect = () => rect({ left: 50, top: 0, width: 200, height: 80 })
    editor.state.doc.children.forEach((_, i) => {
      const dom = editor.view!.renderer.elementAt([i])
      if (dom) dom.getBoundingClientRect = () => rect(BOXES[Math.min(i, 2)]![1])
    })
  }
  layout()
  vi.spyOn(editor, 'coordsAt').mockImplementation((point) => {
    const box = BOXES.find(([p]) => p[0] === Math.min(point.path[0]!, 2))![1]
    return { left: box.left, top: box.top + 2, bottom: box.top + 18 }
  })
  const handleStorage = (editor.storage as unknown as { blockHandle: BlockHandleStorage }).blockHandle
  const menuStorage = (editor.storage as unknown as { blockMenu: BlockMenuStorage }).blockMenu
  return {
    editor: () => editor,
    root,
    layout,
    handleStorage,
    menuStorage,
    outside: utils.getByTestId('outside'),
    handle: () => document.body.querySelector('[data-penline-block-handle]') as HTMLElement | null,
    popup: () => document.body.querySelector('[data-penline-block-menu]') as HTMLElement | null,
    menu: () => document.body.querySelector('[role="menu"]') as HTMLElement | null,
    items: () => [...document.body.querySelectorAll('[role="menuitem"]')] as HTMLElement[],
    selected: () => document.body.querySelector('[role="menuitem"][data-selected]')?.textContent ?? null,
    texts: () => editor.state.doc.children.map((b) => (b as unknown as { type: string }).type).join(','),
  }
}
const pointer = (type: string, x: number, y: number) =>
  act(() => {
    document.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }))
  })
const key = (target: Element, k: string) => act(() => void fireEvent.keyDown(target, { key: k }))

/** Opens the menu for block `i` with a click on its handle (`source: 'pointer'`). */
function clickOpen(t: ReturnType<typeof setup>, i: number) {
  pointer('pointermove', 100, BOXES[i]![1].top + 5)
  const h = t.handle()!
  h.getBoundingClientRect = () => rect({ left: 30, top: BOXES[i]![1].top + 2, width: 16, height: 16 })
  act(() => {
    fireEvent.pointerDown(h, { button: 0, clientX: 38, clientY: BOXES[i]![1].top + 8 })
  })
  pointer('pointerup', 38, BOXES[i]![1].top + 8)
}

/** Opens the menu for the caret's block by keyboard: Alt-F10 focuses the handle, Enter clicks it. */
function keyboardOpen(t: ReturnType<typeof setup>) {
  act(() => t.editor().view!.focus())
  act(() => void t.handleStorage.focusHandle())
  const h = t.handle()!
  expect(document.activeElement).toBe(h)
  h.getBoundingClientRect = () => rect({ left: 30, top: 32, width: 16, height: 16 })
  act(() => void fireEvent.click(h, { detail: 0 }))
}

describe('BlockMenu', () => {
  it('renders nothing until a handle is activated; the handle announces a menu', () => {
    const t = setup()
    expect(t.popup()).toBeNull()
    pointer('pointermove', 100, 35)
    expect(t.handle()!.getAttribute('aria-haspopup')).toBe('menu')
  })

  it('opens on a handle click, below the handle, with the focus in the menu', () => {
    const t = setup(sel([0, 0], 0))
    clickOpen(t, 1)
    const popup = t.popup()!
    expect(popup).not.toBeNull()
    expect(popup.hasAttribute('data-open')).toBe(true)
    expect(popup.getAttribute('data-placement')).toBe('bottom')
    expect(popup.style.position).toBe('fixed')
    expect(popup.style.left).toBe('30px')
    expect(popup.style.top).toBe('48px')
    const menu = t.menu()!
    expect(menu.getAttribute('aria-label')).toBe('Block actions')
    expect(document.activeElement).toBe(menu)
    expect(t.items().map((i) => i.querySelector('[data-part="title"]')!.textContent)).toEqual(['Quote', 'Duplicate', 'Delete'])
    expect(menu.getAttribute('aria-activedescendant')).toBe(t.items()[0]!.id)
    expect(t.selected()).toContain('Quote')
    const labels = [...popup.querySelectorAll('[data-part="group-label"]')].map((l) => l.textContent)
    expect(labels).toEqual(['Turn into', 'Actions'])
    expect(t.items()[0]!.closest('[role="group"]')!.getAttribute('aria-labelledby')).toBe(popup.querySelector('[data-part="group-label"]')!.id)
  })

  it('arrows move the highlight (wrapping), Home / End, a letter jumps; Enter runs it and focuses the editor', () => {
    const t = setup(sel([0, 0], 0))
    clickOpen(t, 1)
    const menu = t.menu()!
    key(menu, 'ArrowUp')
    expect(t.selected()).toContain('Delete')
    key(menu, 'ArrowDown')
    expect(t.selected()).toContain('Quote')
    key(menu, 'End')
    expect(t.selected()).toContain('Delete')
    key(menu, 'Home')
    key(menu, 'd')
    expect(t.selected()).toContain('Duplicate')
    key(menu, 'Enter')
    expect(t.texts()).toBe('paragraph,paragraph,paragraph,paragraph')
    expect(t.popup()).toBeNull()
    expect(document.activeElement).toBe(t.root)
  })

  it('clicking an item runs it (the press keeps the focus in the menu)', () => {
    const t = setup()
    clickOpen(t, 0)
    const quote = t.items()[0]!
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    act(() => void quote.dispatchEvent(down))
    expect(down.defaultPrevented).toBe(true)
    act(() => void fireEvent.click(quote))
    expect(t.texts()).toBe('blockquote,paragraph,paragraph')
    expect(t.popup()).toBeNull()
  })

  it('Escape after a pointer open closes and gives the focus to the editor', () => {
    const t = setup(sel([0, 0], 0))
    clickOpen(t, 2)
    key(t.menu()!, 'Escape')
    expect(t.popup()).toBeNull()
    expect(document.activeElement).toBe(t.root)
    expect(t.texts()).toBe('paragraph,paragraph,paragraph')
  })

  it('Escape after a keyboard open gives the focus back to the handle of that block', () => {
    const t = setup(sel([1, 0], 0))
    keyboardOpen(t)
    expect(t.menuStorage.getState().source).toBe('keyboard')
    expect(document.activeElement).toBe(t.menu())
    expect(t.popup()!.style.top).toBe('48px')
    key(t.menu()!, 'Escape')
    expect(t.popup()).toBeNull()
    expect(document.activeElement).toBe(t.handle())
    expect(t.handleStorage.getState().hover?.path).toEqual([1])
  })

  it('a pointer press outside closes it; so does the focus moving elsewhere', () => {
    const t = setup()
    clickOpen(t, 0)
    act(() => void fireEvent.pointerDown(t.outside))
    expect(t.popup()).toBeNull()
    clickOpen(t, 0)
    expect(t.popup()).not.toBeNull()
    act(() => t.outside.focus())
    expect(t.popup()).toBeNull()
  })

  it('clicking the handle of the open block again closes the menu', () => {
    const t = setup()
    clickOpen(t, 1)
    expect(t.popup()).not.toBeNull()
    clickOpen(t, 1)
    expect(t.popup()).toBeNull()
    expect(document.activeElement).toBe(t.root)
    // Another block's handle: closes, then opens for that block.
    clickOpen(t, 1)
    clickOpen(t, 2)
    expect(t.menuStorage.getState().block?.path).toEqual([2])
    expect(document.activeElement).toBe(t.menu())
  })

  it('reopening for another block while open keeps it open, focused', () => {
    const t = setup()
    clickOpen(t, 0)
    act(() => void t.menuStorage.open({ id: t.editor().state.doc.children[2]!.id, path: [2] }, { source: 'pointer' }))
    expect(t.menuStorage.getState()).toMatchObject({ open: true, block: { path: [2] } })
    expect(t.popup()).not.toBeNull()
    expect(document.activeElement).toBe(t.menu())
  })

  it('pointer moves over the menu do not reach the document (the handle stays)', () => {
    const t = setup()
    clickOpen(t, 0)
    const seen = vi.fn()
    document.addEventListener('pointermove', seen)
    act(() => void t.items()[1]!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true })))
    document.removeEventListener('pointermove', seen)
    expect(seen).not.toHaveBeenCalled()
    expect(t.selected()).toContain('Duplicate')
  })

  it('closes when a doc change removes its block, the focus going back to the editor', () => {
    const t = setup()
    clickOpen(t, 1)
    expect(document.activeElement).toBe(t.menu())
    act(() => void t.editor().dispatch(t.editor().createTransaction().removeNode([1])))
    expect(t.popup()).toBeNull()
    expect(document.activeElement).toBe(t.root)
  })

  it('flips above the anchor when it would overflow the viewport bottom', () => {
    const t = setup()
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(window.innerHeight)
    clickOpen(t, 2)
    // Not enough room below 78px, and none above either: stays below.
    expect(t.popup()!.getAttribute('data-placement')).toBe('bottom')
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
    const below = window.innerHeight - 60
    act(() => t.menuStorage.close())
    act(() => void t.menuStorage.open({ id: t.editor().state.doc.children[2]!.id, path: [2] }, { anchor: rect({ left: 30, top: below, width: 16, height: 16 }) }))
    const popup = t.popup()!
    expect(popup.getAttribute('data-placement')).toBe('top')
    expect(popup.style.transform).toBe('translateY(-100%)')
  })

  it('a search field filters the items and takes the focus', () => {
    const t = setup(undefined, { search: true })
    clickOpen(t, 0)
    const input = t.popup()!.querySelector('[data-part="search"]') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute('aria-controls')).toBe(t.menu()!.id)
    act(() => void fireEvent.change(input, { target: { value: 'del' } }))
    expect(t.items().map((i) => i.textContent)).toEqual(['×Delete'])
    expect(input.getAttribute('aria-activedescendant')).toBe(t.items()[0]!.id)
    act(() => void fireEvent.change(input, { target: { value: 'zzz' } }))
    expect(t.popup()!.querySelector('[data-part="empty"]')!.textContent).toBe('No results')
    key(input, 'Escape')
    expect(t.popup()).toBeNull()
  })

  it('parts and classNames', () => {
    const t = setup(undefined, {
      classNames: { root: 'r', item: 'i', groupLabel: 'g' },
      parts: { group: false },
      renderItem: (item, { selected }) => `${item.id}${selected ? '*' : ''}`,
    })
    clickOpen(t, 0)
    expect(t.popup()!.className).toBe('r')
    expect(t.items().map((i) => i.textContent)).toEqual(['blockquote*', 'duplicate', 'delete'])
    expect(t.items()[0]!.className).toBe('i')
    expect(t.popup()!.querySelector('[role="group"]')).toBeNull()
  })
})
