// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@penline/core'
import { doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { blockquote } from '@penline/blockquote'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { slashMenu, type SlashItem, type SlashMenuState } from '../src/index'
import { SlashMenu, type SlashMenuProps } from '../src/react'

const COORDS = { left: 40, top: 100, bottom: 118 }

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
})

const ran: string[] = []
const item = (id: string, title: string, group?: string, extra: Partial<SlashItem> = {}): SlashItem => ({
  id,
  title,
  group,
  run: () => {
    ran.push(id)
  },
  ...extra,
})
const items: SlashItem[] = [
  item('text', 'Text', 'Basic', { description: 'Plain text', icon: 'T' }),
  item('quote', 'Quote', 'Basic', {
    run: (editor) => {
      ;(editor as unknown as Editor<readonly [typeof blockquote]>).commands.toggleBlockquote()
    },
  }),
  item('bullet', 'Bulleted list', 'Lists'),
]

function setup(menu: Omit<SlashMenuProps, 'editor'> = {}, wrap: (p: typeof slashMenu) => typeof slashMenu = (p) => p) {
  ran.length = 0
  const plugins = [paragraph, blockquote, wrap(slashMenu.configure({ items }))] as const
  let editor!: Editor<typeof plugins>
  function Harness() {
    const e = useEditor({ plugins, content: doc(el('paragraph', txt(''))), selection: sel([0, 0], 0) })
    editor = e
    return (
      <>
        <EditorContent editor={e} data-testid="content" />
        <SlashMenu editor={e} {...menu} />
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
  const key = (k: string) =>
    act(() => {
      root.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k }))
    })
  return {
    editor: () => editor,
    root,
    type,
    key,
    popup: () => document.body.querySelector('[data-penline-slash-menu]') as HTMLElement | null,
    state: () => editor.getPluginState<SlashMenuState>('slashMenu'),
  }
}

describe('SlashMenu', () => {
  it('runs extend overrides: selectSlashItem on Enter and on a click, moveSlashSelection on ArrowDown', () => {
    const calls: string[] = []
    const t = setup({}, (p) =>
      p.extend((parent) => ({
        commands: (ctx) => ({
          ...parent.commands!(ctx),
          selectSlashItem: (i?: number) => () => {
            calls.push(`select:${i ?? 'highlighted'}`)
            return false
          },
          moveSlashSelection: (d: 1 | -1) => () => {
            calls.push(`move:${d}`)
            return false
          },
        }),
      })) as unknown as typeof slashMenu,
    )
    t.type('/')
    t.key('ArrowDown')
    t.key('Enter')
    act(() => {
      t.popup()!.querySelectorAll('[role=option]')[2]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })
    expect(calls).toEqual(['move:1', 'select:highlighted', 'select:2'])
    expect(ran).toEqual([])
    expect(t.state().open).toBe(true)
  })

  it('renders nothing while closed', () => {
    const t = setup()
    expect(t.popup()).toBeNull()
    expect(errors).not.toHaveBeenCalled()
  })

  it('renders the grouped options with listbox / group / option roles, positioned below the trigger', () => {
    const t = setup()
    t.type('/')
    const popup = t.popup()!
    expect(popup.hasAttribute('data-open')).toBe(true)
    expect(popup.style.position).toBe('fixed')
    expect(popup.style.left).toBe('40px')
    expect(popup.style.top).toBe('118px')
    const list = popup.querySelector('[role=listbox]')!
    const groups = [...list.querySelectorAll('[role=group]')]
    expect(groups).toHaveLength(2)
    const labels = groups.map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent)
    expect(labels).toEqual(['Basic', 'Lists'])
    const options = [...popup.querySelectorAll('[role=option]')]
    expect(options.map((o) => o.querySelector('[data-part=title]')?.textContent)).toEqual(['Text', 'Quote', 'Bulleted list'])
    expect(options[0]!.querySelector('[data-part=icon]')?.textContent).toBe('T')
    expect(options[0]!.querySelector('[data-part=description]')?.textContent).toBe('Plain text')
    expect(options.map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(options[0]!.hasAttribute('data-selected')).toBe(true)
    expect(errors).not.toHaveBeenCalled()
  })

  it('the editor root points at the highlighted option while open', () => {
    const t = setup()
    t.type('/')
    const list = t.popup()!.querySelector('[role=listbox]')!
    expect(t.root.getAttribute('aria-controls')).toBe(list.id)
    t.key('ArrowDown')
    const second = t.popup()!.querySelectorAll('[role=option]')[1]!
    expect(t.root.getAttribute('aria-activedescendant')).toBe(second.id)
    expect(second.getAttribute('aria-selected')).toBe('true')
    t.key('Escape')
    expect(t.popup()).toBeNull()
    expect(t.root.hasAttribute('aria-activedescendant')).toBe(false)
    expect(t.root.hasAttribute('aria-controls')).toBe(false)
  })

  it('filters as the query grows; no match shows the empty part', () => {
    const t = setup()
    t.type('/qu')
    expect([...t.popup()!.querySelectorAll('[role=option]')].map((o) => o.id && o.textContent)).toEqual(['Quote'])
    t.type('zz')
    expect(t.popup()!.querySelectorAll('[role=option]')).toHaveLength(0)
    expect(t.popup()!.querySelector('[data-part=empty]')?.textContent).toBe('No results')
    expect(t.root.hasAttribute('aria-activedescendant')).toBe(false)
  })

  it('mousedown on an option runs it (its default prevented, so the editor keeps the focus)', () => {
    const t = setup()
    t.type('/')
    const quote = t.popup()!.querySelectorAll('[role=option]')[1]!
    let prevented = false
    act(() => {
      prevented = !fireEvent.mouseDown(quote)
    })
    expect(prevented).toBe(true)
    expect(stripIds(t.editor().state.doc)).toEqual(stripIds(doc(el('blockquote', el('paragraph', txt(''))))))
    expect(t.popup()).toBeNull()
  })

  it('classNames and parts customize it', () => {
    const t = setup({
      classNames: { root: 'r', popup: 'p', list: 'l', group: 'g', groupLabel: 'gl', item: 'i' },
      renderItem: (it, { selected }) => `${it.title}${selected ? '*' : ''}`,
      emptyLabel: 'Nothing',
    })
    t.type('/')
    const popup = t.popup()!
    expect(popup.className).toBe('r p')
    expect(popup.querySelector('[role=listbox]')!.className).toBe('l')
    expect(popup.querySelector('[role=group]')!.className).toBe('g')
    expect(popup.querySelector('[role=group] > [id]')!.className).toBe('gl')
    expect([...popup.querySelectorAll('[role=option]')].map((o) => [o.className, o.textContent])).toEqual([
      ['i', 'Text*'],
      ['i', 'Quote'],
      ['i', 'Bulleted list'],
    ])
    t.type('zz')
    expect(t.popup()!.textContent).toBe('Nothing')
  })

  it('ariaLabel names the listbox; the empty part is a live status; the highlighted option is scrolled into view', () => {
    const scrolled: string[] = []
    const proto = HTMLElement.prototype as unknown as { scrollIntoView?: (o?: unknown) => void }
    const original = proto.scrollIntoView
    proto.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.id)
    }
    try {
      const t = setup({ ariaLabel: 'Insert a block' })
      t.type('/')
      expect(t.popup()!.querySelector('[role=listbox]')!.getAttribute('aria-label')).toBe('Insert a block')
      t.key('ArrowDown')
      const second = t.popup()!.querySelectorAll('[role=option]')[1]!
      expect(scrolled[scrolled.length - 1]).toBe(second.id)
      // The live region is mounted before anything is empty, so its later text is announced.
      const status = document.querySelector('[data-penline-slash-menu-status]')!
      expect([status.getAttribute('role'), status.getAttribute('aria-live'), status.textContent]).toEqual(['status', 'polite', ''])
      t.type('zz')
      expect(document.querySelector('[data-penline-slash-menu-status]')).toBe(status)
      expect(status.textContent).toBe('No results')
    } finally {
      proto.scrollIntoView = original
    }
  })

  it('parts: { popup: false } renders nothing; the plugin still works from the keyboard', () => {
    const t = setup({ parts: { popup: false } })
    t.type('/quo')
    expect(t.popup()).toBeNull()
    t.key('Enter')
    expect(stripIds(t.editor().state.doc)).toEqual(stripIds(doc(el('blockquote', el('paragraph', txt(''))))))
  })
})
