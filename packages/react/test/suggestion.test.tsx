// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { definePlugin, defineSuggestion, type Editor } from '@penline/core'
import { doc, el, sel, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { EditorContent, SuggestionPopupParts, useEditor, useSuggestionPopup } from '../src/index'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
})

interface Cmd {
  id: string
  group?: string
}

const ALL: Cmd[] = [{ id: 'one', group: 'A' }, { id: 'two', group: 'A' }, { id: 'three', group: 'B' }]
const picked: string[] = []

const cmdSuggestion = defineSuggestion<Cmd, string, { trigger: string }>({
  commands: { accept: 'acceptCmd', move: 'moveCmd', close: 'closeCmd' },
  char: (o) => o.trigger,
  items: (_ctx, query) => ALL.filter((c) => c.id.includes(query)),
  extraEntries: (_ctx, query, items) => (items.length === 0 && query !== '' ? [`make ${query}`] : []),
  select: (_ctx, tr, entry, st): boolean => {
    if (!st.range) return false
    picked.push(entry.type === 'item' ? entry.item.id : entry.extra)
    tr.setSelection({ ranges: [{ anchor: st.range.start, focus: st.range.end }], main: 0 })
    tr.deleteRange()
    return tr.docChanged
  },
  decorationClass: 'cmd-query',
})

const cmd = definePlugin({
  name: 'cmd',
  options: { trigger: '/' },
  commands: (ctx) => {
    const c = cmdSuggestion.commands(ctx)
    return { closeCmd: c.close, moveCmd: c.move, acceptCmd: c.accept }
  },
  ...cmdSuggestion.spec,
})

const COORDS = { left: 40, top: 300, bottom: 318 }

function Popup({ editor }: { editor: Editor<readonly [typeof paragraph, typeof cmd]> }) {
  const api = useSuggestionPopup(editor, cmd, { ariaLabel: 'Commands', groupOf: (c) => c.group })
  return (
    <>
      <SuggestionPopupParts.Popup value={api} attr="data-test-popup">
        {api.entries.length === 0 ? (
          <SuggestionPopupParts.Empty>Nothing</SuggestionPopupParts.Empty>
        ) : (
          <SuggestionPopupParts.List>
            {api.groups.map((g, gi) => (
              <SuggestionPopupParts.Group key={gi} group={gi}>
                {g.items.map(({ item, index }) => (
                  <SuggestionPopupParts.Item key={item.id} index={index}>
                    {item.id}
                  </SuggestionPopupParts.Item>
                ))}
              </SuggestionPopupParts.Group>
            ))}
            {api.extras.map((x, i) => (
              <SuggestionPopupParts.Item key={x} index={api.items.length + i}>
                {x}
              </SuggestionPopupParts.Item>
            ))}
          </SuggestionPopupParts.List>
        )}
      </SuggestionPopupParts.Popup>
      <SuggestionPopupParts.Status attr="data-test-status">{api.open && api.entries.length === 0 ? 'Nothing' : null}</SuggestionPopupParts.Status>
    </>
  )
}

function setup() {
  let editor!: Editor<readonly [typeof paragraph, typeof cmd]>
  function Harness() {
    const e = useEditor({ plugins: [paragraph, cmd], content: doc(el('paragraph', txt(''))), selection: sel([0, 0], 0) })
    editor = e
    return (
      <>
        <EditorContent editor={e} data-testid="content" />
        <Popup editor={e} />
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
  return { editor: () => editor, root, type, key, popup: () => document.body.querySelector('[data-test-popup]') as HTMLElement | null }
}

describe('useSuggestionPopup + SuggestionPopupParts', () => {
  it('renders the popup below the trigger with listbox, groups and options; ARIA on the editor root while open', () => {
    const t = setup()
    expect(t.popup()).toBeNull()
    expect(t.root.hasAttribute('aria-expanded')).toBe(false)
    t.type('/')
    const popup = t.popup()!
    expect([popup.style.position, popup.style.left, popup.style.top]).toEqual(['fixed', '40px', '318px'])
    expect(popup.getAttribute('data-placement')).toBe('bottom')
    expect(popup.hasAttribute('data-open')).toBe(true)
    const list = popup.querySelector('[role=listbox]')!
    expect(list.getAttribute('aria-label')).toBe('Commands')
    const groups = [...popup.querySelectorAll('[role=group]')]
    expect(groups.map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent)).toEqual(['A', 'B'])
    const options = [...popup.querySelectorAll('[role=option]')]
    expect(options.map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect({
      expanded: t.root.getAttribute('aria-expanded'),
      haspopup: t.root.getAttribute('aria-haspopup'),
      autocomplete: t.root.getAttribute('aria-autocomplete'),
      controls: t.root.getAttribute('aria-controls'),
      active: t.root.getAttribute('aria-activedescendant'),
    }).toEqual({ expanded: null, haspopup: 'listbox', autocomplete: 'list', controls: list.id, active: options[0]!.id })
    t.key('ArrowDown')
    expect(t.root.getAttribute('aria-activedescendant')).toBe(options[1]!.id)
    t.key('Escape')
    expect(t.popup()).toBeNull()
    for (const a of ['aria-expanded', 'aria-haspopup', 'aria-autocomplete', 'aria-controls', 'aria-activedescendant'])
      expect(t.root.hasAttribute(a)).toBe(false)
  })

  it('closing restores the root attributes it found, and leaves the others alone', () => {
    const t = setup()
    t.root.setAttribute('aria-controls', 'mine')
    t.root.setAttribute('aria-describedby', 'help')
    t.type('/')
    expect(t.root.getAttribute('aria-controls')).not.toBe('mine')
    t.key('Escape')
    expect(t.root.getAttribute('aria-controls')).toBe('mine')
    expect(t.root.getAttribute('aria-describedby')).toBe('help')
    expect(t.root.hasAttribute('aria-haspopup')).toBe(false)
  })

  it('an extra entry is not highlighted (no active descendant); a click on an option selects it', () => {
    const t = setup()
    t.type('/zz')
    const options = [...t.popup()!.querySelectorAll('[role=option]')]
    expect(options.map((o) => [o.textContent, o.getAttribute('aria-selected')])).toEqual([['make zz', 'false']])
    expect(t.root.hasAttribute('aria-activedescendant')).toBe(false)
    act(() => {
      options[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })
    expect(picked[picked.length - 1]).toBe('make zz')
    expect(t.popup()).toBeNull()
  })

  it('flips above the trigger when the popup would overflow the viewport bottom', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(400)
    const t = setup()
    t.type('/')
    const popup = t.popup()!
    expect(popup.getAttribute('data-placement')).toBe('top')
    expect([popup.style.top, popup.style.transform]).toEqual(['300px', 'translateY(-100%)'])
  })

  it('scrolls the highlighted option into view; the status region is always mounted', () => {
    const scrolled: string[] = []
    const proto = HTMLElement.prototype as unknown as { scrollIntoView?: (o?: unknown) => void }
    const original = proto.scrollIntoView
    proto.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.id)
    }
    try {
      const t = setup()
      const status = document.querySelector('[data-test-status]')!
      expect([status.getAttribute('role'), status.getAttribute('aria-live'), status.textContent]).toEqual(['status', 'polite', ''])
      t.type('/')
      t.key('ArrowDown')
      expect(scrolled[scrolled.length - 1]).toBe(t.popup()!.querySelectorAll('[role=option]')[1]!.id)
      t.key('Escape')
      t.type(' /qq')
      expect(document.querySelector('[data-test-status]')).toBe(status)
      expect(t.popup()!.querySelector('[role=option]')?.textContent).toBe('make qq')
    } finally {
      proto.scrollIntoView = original
    }
  })
})
