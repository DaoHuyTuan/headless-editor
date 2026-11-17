// @vitest-environment happy-dom
import { StrictMode, type ComponentType } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nodeSelection, type Editor, type ElementNode, type NodeViewPropsOf } from '@penline/core'
import { doc, el, sel, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { tag, type TagItem, type TagState } from '../src/index'
import { TagSuggestion, TagView, type TagSuggestionProps } from '../src/react'

interface Request {
  query: string
  resolve: (items: TagItem[]) => void
}

const bug: TagItem = { id: 't1', label: 'bug', color: 'red' }
const build: TagItem = { id: 't2', label: 'build' }
const COORDS = { left: 40, top: 100, bottom: 118 }
const flush = () => new Promise<void>((r) => setTimeout(r, 0))

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
})

type View = ComponentType<NodeViewPropsOf<typeof tag>>

function setup({
  view = TagView,
  suggestion = {},
  wrap = (p) => p,
}: { view?: View; suggestion?: Omit<TagSuggestionProps, 'editor'>; wrap?: (p: typeof tag) => typeof tag } = {}) {
  const requests: Request[] = []
  const items = vi.fn((query: string) => new Promise<TagItem[]>((resolve) => requests.push({ query, resolve })))
  const onCreate = vi.fn()
  const plugins = [paragraph, wrap(tag.configure({ items, onCreate }))] as const
  let editor!: Editor<typeof plugins>
  function Harness() {
    const e = useEditor({
      plugins,
      content: doc(
        el('paragraph', txt('hi '), el('tag', { label: 'bug', color: 'red' }), txt(' '), el('tag', { label: 'x', color: '#0a7' }), txt(' ')),
      ),
      selection: sel([0, 4], 1),
      nodeViews: { tag: view },
    })
    editor = e
    return (
      <>
        <EditorContent editor={e} data-testid="content" />
        <TagSuggestion editor={e} {...suggestion} />
      </>
    )
  }
  const utils = render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  const root = utils.getByTestId('content')
  vi.spyOn(editor, 'coordsAt').mockReturnValue(COORDS)
  act(() => editor.view!.focus())
  const type = (text: string) =>
    act(() => {
      for (const ch of text)
        root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: ch }))
    })
  const resolve = (list: TagItem[]) =>
    act(async () => {
      requests[requests.length - 1]!.resolve(list)
      await flush()
    })
  return {
    editor: () => editor,
    root,
    type,
    resolve,
    onCreate,
    tags: () => [...root.querySelectorAll('[data-penline-tag]')] as HTMLElement[],
    popup: () => document.body.querySelector('[data-penline-tag-suggestion]') as HTMLElement | null,
    state: () => editor.getPluginState<TagState>('tag'),
  }
}

describe('TagView', () => {
  it('renders #label with data-color; a CSS color also sets --penline-tag-color', () => {
    const t = setup()
    const [a, b] = t.tags()
    expect(a!.textContent).toBe('#bug')
    expect(a!.getAttribute('data-color')).toBe('red')
    expect(a!.style.getPropertyValue('--penline-tag-color')).toBe('')
    expect(b!.getAttribute('data-color')).toBe('#0a7')
    expect(b!.style.getPropertyValue('--penline-tag-color')).toBe('#0a7')
    expect(errors).not.toHaveBeenCalled()
  })

  it('carries data-selected when node-selected', () => {
    const t = setup()
    act(() => {
      const e = t.editor()
      e.dispatch(e.createTransaction().setSelection(nodeSelection(e.state.doc, e.registry, [0, 1])))
    })
    expect(t.tags()[0]!.hasAttribute('data-selected')).toBe(true)
  })

  it('parts and classNames apply', () => {
    const t = setup({ view: (p) => <TagView {...p} parts={{ label: false }} classNames={{ root: 'chip' }} /> })
    expect(t.tags()[0]!.textContent).toBe('')
    expect(t.tags()[0]!.classList.contains('chip')).toBe(true)
  })
})

describe('TagSuggestion', () => {
  it('runs extend overrides: acceptSuggestion on Enter, insertTag / createTag on a click', async () => {
    const calls: string[] = []
    const t = setup({
      wrap: (p) =>
        p.extend((parent) => ({
          commands: (ctx) => ({
            ...parent.commands!(ctx),
            acceptSuggestion: () => () => {
              calls.push('accept')
              return false
            },
            insertTag: (item: TagItem) => () => {
              calls.push(`insert:${item.label}`)
              return false
            },
            createTag: (label: string) => () => {
              calls.push(`create:${label}`)
              return false
            },
          }),
        })) as unknown as typeof tag,
    })
    t.type('#b')
    await t.resolve([bug])
    act(() => {
      t.root.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }))
    })
    const options = () => [...t.popup()!.querySelectorAll('[role=option]')]
    for (const i of [0, 1])
      act(() => {
        options()[i]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      })
    expect(calls).toEqual(['accept', 'insert:bug', 'create:b'])
    expect(t.state().open).toBe(true)
  })

  it('is not rendered while closed', () => {
    expect(setup().popup()).toBeNull()
  })

  it('lists the items then the create entry, with ARIA roles; the first is selected', async () => {
    const t = setup()
    t.type('#bu')
    await t.resolve([bug, build])
    const popup = t.popup()!
    expect(popup.parentElement).toBe(document.body)
    expect(popup.style.left).toBe('40px')
    expect(popup.style.top).toBe('118px')
    const options = [...popup.querySelectorAll('[role=option]')]
    expect(options.map((o) => o.textContent)).toEqual(['#bug', '#build', 'Create #bu'])
    expect(options[0]!.hasAttribute('data-selected')).toBe(true)
    expect(options[2]!.hasAttribute('data-create')).toBe(true)
    expect(popup.querySelector('[role=listbox]')).not.toBeNull()
  })

  it('clicking an item inserts it', async () => {
    const t = setup()
    t.type('#bu')
    await t.resolve([bug, build])
    const option = t.popup()!.querySelectorAll('[role=option]')[1]!
    const prevented = !fireEvent.mouseDown(option)
    expect(prevented).toBe(true)
    expect(t.popup()).toBeNull()
    const kids = (t.editor().getJSON().children[0] as ElementNode).children!
    expect(kids.filter((k) => 'type' in k).map((k) => (k as ElementNode).data.label)).toEqual(['bug', 'x', 'build'])
  })

  it('the create entry alone is not highlighted, and the editor has no active descendant', async () => {
    const t = setup()
    t.type('#new')
    await t.resolve([])
    const option = t.popup()!.querySelector('[data-create]')!
    expect(option.hasAttribute('data-selected')).toBe(false)
    expect(t.root.hasAttribute('aria-activedescendant')).toBe(false)
  })

  it('clicking the create entry creates the tag and calls onCreate', async () => {
    const t = setup()
    t.type('#new')
    await t.resolve([])
    const option = t.popup()!.querySelector('[data-create]')!
    fireEvent.mouseDown(option)
    const kids = (t.editor().getJSON().children[0] as ElementNode).children!
    expect(kids.filter((k) => 'type' in k).map((k) => (k as ElementNode).data)).toContainEqual({ label: 'new' })
    expect(t.onCreate).toHaveBeenCalledWith('new')
  })

  it('renderItem and renderCreate customize the entries', async () => {
    const t = setup({
      suggestion: { renderItem: (i) => `T:${i.label}`, renderCreate: (label) => `+ ${label}` },
    })
    t.type('#bu')
    await t.resolve([bug])
    expect([...t.popup()!.querySelectorAll('[role=option]')].map((o) => o.textContent)).toEqual(['T:bug', '+ bu'])
    expect(errors).not.toHaveBeenCalled()
  })
})
