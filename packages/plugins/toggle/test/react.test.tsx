// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findPathById, type Doc, type Editor, type ElementNode, type NodeViewPropsOf, type Selection } from '@penline/core'
import { createTestEditor, doc, el, sel, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { toggleBody, togglePlugins } from '../src/index'
import { toggleNodeViews, useToggleBodyOpen } from '../src/react'

let errors: ReturnType<typeof vi.spyOn>
let warns: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
  warns = vi.spyOn(console, 'warn')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
})

const plugins = [paragraph, ...togglePlugins] as const
type TestEditor = Editor<typeof plugins>
const p = (s: string) => el('paragraph', txt(s))
const tg = (summary: string, blocks = [p('')], open = true) =>
  el('toggle', { open }, el('toggleSummary', txt(summary)), el('toggleBody', ...blocks))

function setup(content: Doc = doc(tg('Title', [p('inside')])), selection: Selection = sel([0, 0, 0], 2)) {
  let editor!: TestEditor
  function Harness() {
    const e = useEditor({ plugins, content, selection, nodeViews: toggleNodeViews })
    editor = e
    return <EditorContent editor={e} data-testid="content" />
  }
  const utils = render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  const root = utils.getByTestId('content')
  act(() => editor.view!.focus())
  const toggles = () => [...root.querySelectorAll('[data-penline-toggle]')] as HTMLElement[]
  const button = (i = 0) => toggles()[i]!.querySelector('button') as HTMLButtonElement
  const body = (i = 0) => toggles()[i]!.querySelector('[data-penline-toggle-body]') as HTMLElement
  return { editor: () => editor, root, toggles, button, body }
}

describe('ToggleView', () => {
  it('renders a non-editable gutter with an ignored disclosure button, then the editable summary and body', () => {
    const t = setup()
    const [view] = t.toggles()
    expect(view!.hasAttribute('data-open')).toBe(true)
    const button = t.button()
    expect(button.closest('[contenteditable="false"]')).not.toBeNull()
    expect(button.hasAttribute('data-editor-ignore')).toBe(true)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe('Toggle')
    expect(button.type).toBe('button')
    expect(view!.querySelector('summary')!.textContent).toBe('Title')
    expect(t.body().textContent).toBe('inside')
    expect(t.body().hidden).toBe(false)
    // No non-editable ancestor between the body content and the editor root.
    for (let n = t.body().parentElement; n && n !== t.root; n = n.parentElement)
      expect(n.getAttribute('contenteditable')).not.toBe('false')
    expect(warns).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })

  it('clicking the button collapses and expands; the body stays in the DOM and the doc', () => {
    const t = setup()
    act(() => void fireEvent.click(t.button()))
    expect(t.editor().state.doc.children[0]!.data).toEqual({ open: false })
    expect(t.toggles()[0]!.hasAttribute('data-open')).toBe(false)
    expect(t.button().getAttribute('aria-expanded')).toBe('false')
    expect(t.body().hidden).toBe(true)
    expect(t.body().textContent).toBe('inside')
    act(() => void fireEvent.click(t.button()))
    expect(t.editor().state.doc.children[0]!.data).toEqual({ open: true })
    expect(t.body().hidden).toBe(false)
    expect(errors).not.toHaveBeenCalled()
  })

  it('a click moves a caret out of the body it hides; mousedown is prevented so the editor keeps focus', () => {
    const t = setup(doc(tg('Title', [p('inside')])), sel([0, 1, 0, 0], 3))
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    t.button().dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    act(() => void fireEvent.click(t.button()))
    expect(t.editor().state.selection).toEqual(sel([0, 0, 0], 5))
  })

  it('follows a command and undo, and nested toggles hide only their own body', () => {
    const t = setup(doc(tg('Outer', [tg('Inner', [p('x')], false)])), sel([0, 0, 0], 1))
    expect(t.body(1).hidden).toBe(true)
    expect(t.body(0).hidden).toBe(false)
    act(() => void t.editor().commands.toggleOpen([0, 1, 0]))
    expect(t.body(1).hidden).toBe(false)
    act(() => void t.editor().commands.undo())
    expect(t.body(1).hidden).toBe(true)
  })
})

describe('useToggleBodyOpen', () => {
  it('looks the body up again only when it moved, not on every transaction', () => {
    const editor = createTestEditor({ plugins, doc: doc(p('x'), tg('S', [p('a')])), selection: sel([0, 0], 0) })
    const bodyNode = (editor.state.doc.children[1] as ElementNode).children![1] as ElementNode
    const getPos = vi.fn(() => findPathById(editor.state.doc, bodyNode.id))
    const props = { editor, getPos, node: bodyNode } as unknown as NodeViewPropsOf<typeof toggleBody>
    const { result } = renderHook(() => useToggleBodyOpen(props))
    expect(result.current).toBe(true)
    const calls = getPos.mock.calls.length
    // Selection-only transactions and edits that keep its path: no lookup.
    for (let i = 0; i < 5; i++)
      act(() => editor.dispatch(editor.createTransaction().setSelection(sel([0, 0], i % 2)).setMeta('addToHistory', false)))
    act(() => void editor.commands.insertText('y'))
    expect(getPos.mock.calls.length).toBe(calls)
    act(() => void editor.commands.setToggleOpen(false, [1]))
    expect(result.current).toBe(false)
    expect(getPos.mock.calls.length).toBe(calls)
    // A block inserted before it moves it: one lookup, then the new path is reused.
    act(() =>
      editor.dispatch(
        editor.createTransaction().insertNode([0], { id: 'new', type: 'paragraph', data: {}, children: [{ text: '', marks: [] }] }),
      ),
    )
    expect(getPos.mock.calls.length).toBe(calls + 1)
    act(() => void editor.commands.setToggleOpen(true, [2]))
    expect(result.current).toBe(true)
    expect(getPos.mock.calls.length).toBe(calls + 1)
  })
})
