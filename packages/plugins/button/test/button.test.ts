// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { nodeSelection } from '@penline/core'
import type { Doc, ElementNode, Selection } from '@penline/core'
import { serializeHTML } from '@penline/core/internal'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { button, safeHref } from '../src/index'

const p = (s = '') => el('paragraph', txt(s))
const btn = (data: Record<string, unknown>): ElementNode => ({ id: 'b', type: 'button', data }) as ElementNode
const caret = (path: number[], offset: number): Selection => sel(path, offset)

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

function setup(content: Doc, selection: Selection, plugin = button) {
  const ed = createTestEditor({ plugins: [paragraph, plugin], doc: content, selection })
  return { ed, json: () => stripIds(ed.getJSON()) as Doc }
}
const types = (d: Doc) => d.children.map((c) => c.type)
const parse = (html: string) => createTestEditor({ plugins: [paragraph, button], content: html })
const buttons = (d: Doc) => d.children.filter((c) => c.type === 'button') as ElementNode[]

function select(ed: ReturnType<typeof setup>['ed'], path: number[]) {
  const tr = ed.createTransaction()
  tr.setSelection(nodeSelection(tr.doc, ed.registry, path))
  ed.dispatch(tr)
}

describe('safeHref', () => {
  it.each(['https://x.test/a', 'http://x.test', 'mailto:a@b.c', 'tel:+123', '/path', '#anchor', 'page.html', '?q=1'])('allows %s', (h) => {
    expect(safeHref(h)).toBe(h)
  })
  it.each(['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', ''])(
    'rejects %j',
    (h) => {
      expect(safeHref(h)).toBeNull()
    },
  )
})

describe('data schema', () => {
  it('accepts label, href and variant; rejects unsafe href, bad variant, missing label', () => {
    const { ed } = setup(doc(p('a')), caret([0, 0], 0))
    const ok = (d: unknown) => ed.registry.validateData('button', d as never).ok
    expect(ok({ label: 'Go', href: 'https://x.test', variant: 'secondary' })).toBe(true)
    expect(ok({ label: 'Go' })).toBe(true)
    expect(ok({ label: 'Go', href: 'javascript:alert(1)' })).toBe(false)
    expect(ok({ label: 'Go', variant: 'danger' })).toBe(false)
    expect(ok({})).toBe(false)
    expect(ok({ label: 5 })).toBe(false)
  })

  it('an empty href means no href', () => {
    const { ed } = setup(doc(p('a')), caret([0, 0], 0))
    const r = ed.registry.validateData('button', { label: 'Go', href: '' } as never)
    expect(r.ok && r.data).toEqual({ label: 'Go' })
  })
})

describe('HTML', () => {
  it('always renders an <a role=button>: href when safe, tabindex without, data-variant only for secondary', () => {
    const withHref = createTestEditor({ plugins: [paragraph, button], doc: doc(p('x'), btn({ label: 'Go', href: 'https://x.test', variant: 'secondary' })) })
    expect(withHref.getHTML()).toBe(
      '<p>x</p><a data-penline-button="" role="button" href="https://x.test" data-variant="secondary">Go</a>',
    )
    const without = createTestEditor({ plugins: [paragraph, button], doc: doc(p('x'), btn({ label: 'Go' })) })
    expect(without.getHTML()).toBe('<p>x</p><a data-penline-button="" role="button" tabindex="0">Go</a>')
  })

  it('merges HTMLAttributes first: data-driven attributes win', () => {
    const ed = createTestEditor({
      plugins: [paragraph, button.configure({ HTMLAttributes: { class: 'btn', href: 'javascript:alert(1)' } })],
      doc: doc(p('x'), btn({ label: 'Go', href: 'https://x.test' })),
    })
    expect(ed.getHTML()).toContain('class="btn"')
    expect(ed.getHTML()).toContain('href="https://x.test"')
  })

  it('renderHTML never emits an unsafe href', () => {
    const ed = createTestEditor({ plugins: [paragraph, button], doc: doc(p('x')) })
    // An unvalidated doc handed straight to the serializer.
    const raw = doc(btn({ label: 'Go', href: 'javascript:alert(1)' }))
    expect(serializeHTML(raw, ed.registry, (name) => ed.getPluginOptions(name))).toBe(
      '<a data-penline-button="" role="button" tabindex="0">Go</a>',
    )
  })

  it('parses <a role=button>', () => {
    const ed = parse('<p>x</p><a role="button" href="https://x.test" data-variant="secondary">Go</a>')
    expect(buttons(ed.state.doc as Doc)[0]!.data).toEqual({ label: 'Go', href: 'https://x.test', variant: 'secondary' })
  })

  it.each([
    { label: 'Go', href: 'https://x.test', variant: 'secondary' },
    { label: 'Go', href: 'https://x.test' },
    { label: 'Stay', variant: 'secondary' },
    { label: 'Stay' },
  ])('round-trips %j through getHTML and content', (data) => {
    const ed = createTestEditor({ plugins: [paragraph, button], doc: doc(p('x'), btn(data)) })
    const back = parse(ed.getHTML())
    expect(buttons(back.state.doc as Doc).map((b) => b.data)).toEqual([data])
  })

  it('round-trips through setContent and a clipboard HTML paste', () => {
    const src = createTestEditor({ plugins: [paragraph, button], doc: doc(p('x'), btn({ label: 'A', href: '/a' }), btn({ label: 'B' })) })
    const html = src.getHTML()
    const ed = createTestEditor({ plugins: [paragraph, button], doc: doc(p('z')), selection: caret([0, 0], 1) })
    ed.setContent(html)
    expect(buttons(ed.state.doc as Doc).map((b) => b.data)).toEqual([{ label: 'A', href: '/a' }, { label: 'B' }])
    const target = setup(doc(p('z')), caret([0, 0], 1))
    target.ed.handleIntent({
      inputType: 'insertFromPaste',
      data: null,
      range: null,
      dataTransfer: { getData: (t: string) => (t === 'text/html' ? html : '') } as unknown as DataTransfer,
    })
    expect(buttons(target.ed.state.doc as Doc).map((b) => b.data)).toEqual([{ label: 'A', href: '/a' }, { label: 'B' }])
  })

  it('an <a role=button> without an href is a button without one', () => {
    expect(buttons(parse('<p>x</p><a role="button">Stay</a>').state.doc as Doc)[0]!.data).toEqual({ label: 'Stay' })
  })

  it('parses any <a> carrying data-penline-button; a plain <a> or <button> is not a button', () => {
    expect(types(parse('<a data-penline-button href="/x">Hi</a>').state.doc as Doc)).toContain('button')
    expect(types(parse('<p>a</p><a href="/x">Hi</a>').state.doc as Doc)).not.toContain('button')
    expect(types(parse('<p>a</p><button>Hi</button>').state.doc as Doc)).not.toContain('button')
  })

  it('an unsafe href is dropped (the button is kept); an empty label drops the node; a bad variant is ignored', () => {
    const a = parse('<a role="button" href="javascript:alert(1)" data-variant="danger">Go</a>')
    expect(buttons(a.state.doc as Doc)[0]!.data).toEqual({ label: 'Go' })
    expect(buttons(parse('<a role="button" href="/x">  </a>').state.doc as Doc)).toHaveLength(0)
  })

  it('collapses whitespace in the label', () => {
    const ed = parse('<a role="button" href="/x">  Click \n  me </a>')
    expect(buttons(ed.state.doc as Doc)[0]!.data.label).toBe('Click me')
  })
})

describe('insertButton', () => {
  it('inserts a button after the caret block with a caret after it', () => {
    const { ed, json } = setup(doc(p('ab')), caret([0, 0], 1))
    expect(ed.commands.insertButton({ label: 'Go', href: 'https://x.test', variant: 'secondary' })).toBe(true)
    expect(types(json())).toEqual(['paragraph', 'button', 'paragraph'])
    expect(buttons(ed.state.doc as Doc)[0]!.data).toEqual({ label: 'Go', href: 'https://x.test', variant: 'secondary' })
    expect(ed.state.selection).toEqual(caret([2, 0], 0))
  })

  it('refuses an unsafe href, a non-string label and a bad variant, with no ops', () => {
    const { ed, json } = setup(doc(p('ab')), caret([0, 0], 1))
    expect(ed.commands.insertButton({ label: 'Go', href: 'javascript:alert(1)' })).toBe(false)
    expect(ed.commands.insertButton({ label: 5 as unknown as string })).toBe(false)
    expect(ed.commands.insertButton({ label: 'Go', variant: 'danger' as 'primary' })).toBe(false)
    expect(json()).toEqual(stripIds(doc(p('ab'))))
  })

  it('one undo restores doc and selection', () => {
    const start = caret([0, 0], 1)
    const { ed, json } = setup(doc(p('ab')), start)
    ed.commands.insertButton({ label: 'Go' })
    ed.commands.undo()
    expect(json()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.state.selection).toEqual(start)
    ed.commands.redo()
    expect(types(json())).toContain('button')
  })
})

describe('updateButton', () => {
  const start = () => {
    const s = setup(doc(p('a'), btn({ label: 'Go', href: 'https://x.test' }), p('b')), caret([0, 0], 0))
    select(s.ed, [1])
    return s
  }

  it('merges into the node-selected button', () => {
    const { ed } = start()
    expect(ed.commands.updateButton({ label: 'Stop', variant: 'secondary' })).toBe(true)
    expect(buttons(ed.state.doc as Doc)[0]!.data).toEqual({ label: 'Stop', href: 'https://x.test', variant: 'secondary' })
  })

  it('an empty href removes the href', () => {
    const { ed } = start()
    expect(ed.commands.updateButton({ href: '' })).toBe(true)
    expect(buttons(ed.state.doc as Doc)[0]!.data).toEqual({ label: 'Go' })
  })

  it('refuses an unsafe href with no ops, and does nothing without a node-selected button', () => {
    const { ed } = start()
    expect(ed.commands.updateButton({ href: 'javascript:alert(1)' })).toBe(false)
    expect(buttons(ed.state.doc as Doc)[0]!.data).toEqual({ label: 'Go', href: 'https://x.test' })
    const other = setup(doc(p('a'), btn({ label: 'Go' })), caret([0, 0], 0))
    expect(other.ed.commands.updateButton({ label: 'X' })).toBe(false)
  })

  it('one undo restores the data', () => {
    const { ed } = start()
    ed.commands.updateButton({ label: 'Stop' })
    ed.commands.undo()
    expect(buttons(ed.state.doc as Doc)[0]!.data).toEqual({ label: 'Go', href: 'https://x.test' })
  })
})

describe('node selection and paste', () => {
  it('Backspace removes a node-selected button', () => {
    const { ed, json } = setup(doc(p('a'), btn({ label: 'Go' }), p('b')), caret([0, 0], 0))
    select(ed, [1])
    ed.handleIntent({ inputType: 'deleteContentBackward', data: null, range: null })
    expect(types(json())).not.toContain('button')
  })

  it('pasting <a role=button> html inserts a button', () => {
    const { ed } = setup(doc(p('a')), caret([0, 0], 1))
    ed.handleIntent({
      inputType: 'insertFromPaste',
      data: null,
      range: null,
      dataTransfer: {
        getData: (t: string) => (t === 'text/html' ? '<p>x</p><a role="button" href="https://x.test">Go</a>' : ''),
      } as unknown as DataTransfer,
    })
    expect(buttons(ed.state.doc as Doc)).toHaveLength(1)
  })
})
