// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Editor, type Mark, type Selection } from '@penline/core'
import { doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { link } from '../src/index'
import { LinkPopover, type LinkPopoverProps } from '../src/react'

const L = (href: string): Mark => ({ type: 'link', data: { href } })
const COORDS = { left: 40, top: 100, bottom: 118 }
const plugins = [paragraph, link] as const
const content = doc(el('paragraph', txt('go '), txt('here', L('https://a.com')), txt(' now')))

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
})

function setup(selection: Selection, props: Omit<LinkPopoverProps, 'editor'> = {}) {
  let editor!: Editor<typeof plugins>
  function Harness() {
    const e = useEditor({ plugins, content, selection })
    editor = e
    return (
      <>
        <EditorContent editor={e} data-testid="content" />
        <LinkPopover editor={e} {...props} />
      </>
    )
  }
  const utils = render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  vi.spyOn(editor, 'coordsAt').mockReturnValue(COORDS)
  act(() => editor.view!.focus())
  return {
    editor: () => editor,
    root: utils.getByTestId('content'),
    popup: () => document.body.querySelector('[data-penline-link-popover]') as HTMLElement | null,
    input: () => document.body.querySelector('[data-penline-link-popover] input') as HTMLInputElement | null,
    json: () => stripIds(editor.getJSON()),
  }
}

describe('LinkPopover', () => {
  it('shows the link at the caret with open / edit / remove; remove unlinks', () => {
    const t = setup(sel([0, 1], 2))
    const popup = t.popup()!
    expect(popup).not.toBeNull()
    expect(popup.style.top).toBe('118px')
    const a = popup.querySelector('a')!
    expect(a.getAttribute('href')).toBe('https://a.com')
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    act(() => fireEvent.click(popup.querySelectorAll('button')[1]!))
    expect(t.json()).toEqual(stripIds(doc(el('paragraph', txt('go here now')))))
    expect(t.popup()).toBeNull()
    expect(errors).not.toHaveBeenCalled()
  })

  it('no popover outside a link', () => {
    const t = setup(sel([0, 0], 1))
    expect(t.popup()).toBeNull()
  })

  it('Edit shows the input filled with the href; Enter applies the new one to the whole link', () => {
    const t = setup(sel([0, 1], 2))
    act(() => fireEvent.click(t.popup()!.querySelectorAll('button')[0]!))
    expect(t.popup()!.hasAttribute('data-editing')).toBe(true)
    expect(t.input()!.value).toBe('https://a.com')
    act(() => fireEvent.change(t.input()!, { target: { value: 'https://b.com' } }))
    act(() => fireEvent.keyDown(t.input()!, { key: 'Enter' }))
    expect(t.json()).toEqual(stripIds(doc(el('paragraph', txt('go '), txt('here', L('https://b.com')), txt(' now')))))
    expect(t.popup()!.hasAttribute('data-editing')).toBe(false)
  })

  it('Mod-k with a range opens an empty input; a URL + Enter links the range', () => {
    const t = setup(sel([0, 2], 1, [0, 2], 4))
    expect(t.popup()).toBeNull()
    act(() => {
      fireEvent.keyDown(t.root, { key: 'k', ctrlKey: true })
    })
    expect(t.input()!.value).toBe('')
    act(() => fireEvent.change(t.input()!, { target: { value: 'www.c.com' } }))
    act(() => fireEvent.keyDown(t.input()!, { key: 'Enter' }))
    expect(t.json()).toEqual(
      stripIds(doc(el('paragraph', txt('go '), txt('here', L('https://a.com')), txt(' '), txt('now', L('https://www.c.com'))))),
    )
  })

  it('an unsafe URL is rejected and the input stays, marked invalid; Escape closes', () => {
    const t = setup(sel([0, 2], 1, [0, 2], 4))
    act(() => {
      fireEvent.keyDown(t.root, { key: 'k', ctrlKey: true })
    })
    act(() => fireEvent.change(t.input()!, { target: { value: 'javascript:alert(1)' } }))
    act(() => fireEvent.keyDown(t.input()!, { key: 'Enter' }))
    expect(t.json()).toEqual(stripIds(content))
    expect(t.popup()!.hasAttribute('data-invalid')).toBe(true)
    expect(t.input()!.getAttribute('aria-invalid')).toBe('true')
    act(() => fireEvent.keyDown(t.input()!, { key: 'Escape' }))
    expect(t.popup()).toBeNull()
  })

  it('Mod-k at a caret outside links inserts the URL linked', () => {
    const t = setup(sel([0, 0], 3))
    act(() => {
      fireEvent.keyDown(t.root, { key: 'k', ctrlKey: true })
    })
    act(() => fireEvent.change(t.input()!, { target: { value: 'https://d.com' } }))
    act(() => fireEvent.keyDown(t.input()!, { key: 'Enter' }))
    expect(t.json()).toEqual(
      stripIds(doc(el('paragraph', txt('go '), txt('https://d.com', L('https://d.com')), txt('here', L('https://a.com')), txt(' now')))),
    )
  })

  it('focus moving to another input closes the URL input and stays there; Escape gives it back to the editor', () => {
    const t = setup(sel([0, 2], 1, [0, 2], 4))
    const other = document.createElement('input')
    document.body.appendChild(other)
    act(() => {
      fireEvent.keyDown(t.root, { key: 'k', ctrlKey: true })
    })
    expect(t.popup()!.getAttribute('role')).toBe('dialog')
    expect(t.popup()!.getAttribute('aria-label')).toBe('Edit link')
    act(() => {
      other.focus()
      fireEvent.blur(t.input()!, { relatedTarget: other })
    })
    expect(t.input()).toBeNull()
    expect(document.activeElement).toBe(other)
    // Escape in the input: closes and refocuses the editor.
    act(() => {
      fireEvent.keyDown(t.root, { key: 'k', ctrlKey: true })
    })
    act(() => fireEvent.keyDown(t.input()!, { key: 'Escape' }))
    expect(t.input()).toBeNull()
    expect(document.activeElement).toBe(t.root)
    other.remove()
  })

  it('the preview is a toolbar; Escape in the editor hides it until the selection moves', () => {
    const t = setup(sel([0, 1], 2))
    expect(t.popup()!.getAttribute('role')).toBe('toolbar')
    expect(t.popup()!.getAttribute('aria-label')).toBe('Link')
    act(() => {
      fireEvent.keyDown(t.root, { key: 'Escape' })
    })
    expect(t.popup()).toBeNull()
    act(() => {
      const tr = t.editor().createTransaction()
      tr.setSelection(sel([0, 1], 1))
      t.editor().dispatch(tr)
    })
    expect(t.popup()).not.toBeNull()
  })

  it('parts and classNames customize the popover', () => {
    const t = setup(sel([0, 1], 2), { parts: { removeButton: false }, classNames: { popup: 'pop', preview: 'pv' } })
    expect(t.popup()!.className).toBe('pop')
    expect(t.popup()!.querySelector('a')!.className).toBe('pv')
    expect(t.popup()!.querySelectorAll('button')).toHaveLength(1)
  })
})
