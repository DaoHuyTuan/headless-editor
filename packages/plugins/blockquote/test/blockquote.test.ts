// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { createSelection, definePlugin, mainRange } from '@penline/core'
import type { Doc, ElementNode, Node, Selection } from '@penline/core'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { bold } from '@penline/bold'
import { paragraph } from '@penline/paragraph'
import { blockquote } from '../src/index'

const p = (s: string) => el('paragraph', txt(s))
const q = (...children: Node[]) => el('blockquote', ...children)
const caret = (path: number[], offset: number): Selection => sel(path, offset)
const carets = (...at: [number[], number][]): Selection =>
  createSelection(at.map(([path, offset]) => ({ anchor: { path, offset }, focus: { path, offset } })), 0)

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

function setup(content: Doc, selection: Selection, plugin = blockquote) {
  const ed = createTestEditor({ plugins: [paragraph, bold, plugin], doc: content, selection })
  const type = (s: string) => {
    for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
  }
  return { ed, type, json: () => stripIds(ed.getJSON()) }
}

type Ed = ReturnType<typeof setup>['ed']

const intent = (ed: Ed, inputType: string) => ed.handleIntent({ inputType, data: null, range: null })

const paste = (ed: Ed, data: Record<string, string>) =>
  ed.handleIntent({
    inputType: 'insertFromPaste',
    data: null,
    range: ed.state.selection && mainRange(ed.state.selection),
    dataTransfer: { getData: (t: string) => data[t] ?? '' } as unknown as DataTransfer,
  })

describe('blockquote schema and HTML', () => {
  it('renders <blockquote> around its blocks, merging HTMLAttributes', () => {
    const { ed } = setup(doc(q(p('a'), p('b'))), caret([0, 0, 0], 0), blockquote.configure({ HTMLAttributes: { class: 'quote' } }))
    expect(ed.getHTML()).toBe('<blockquote class="quote"><p>a</p><p>b</p></blockquote>')
  })

  it('parses <blockquote> with nested blocks, and wraps loose inline text in a paragraph', () => {
    const ed = createTestEditor({ plugins: [paragraph, blockquote], content: '<blockquote><p>a</p><p>b</p></blockquote><blockquote>loose</blockquote>' })
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(q(p('a'), p('b')), q(p('loose')))))
  })

  it('without the plugin the tag is unwrapped as before', () => {
    const ed = createTestEditor({ plugins: [paragraph], content: '<blockquote><p>a</p></blockquote>' })
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p('a'))))
  })

  it('normalizes an empty quote by filling it', () => {
    const { json } = setup(doc(q()), caret([0, 0, 0], 0))
    expect(json()).toEqual(stripIds(doc(q(p('')))))
  })
})

describe('toggleBlockquote', () => {
  it('wraps the block holding the caret', () => {
    const { ed, json } = setup(doc(p('a'), p('b')), caret([1, 0], 1))
    expect(ed.commands.toggleBlockquote()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'), q(p('b')))))
    expect(ed.state.selection).toEqual(caret([1, 0, 0], 1))
    expect(ed.isActive('blockquote')).toBe(true)
  })

  it('wraps every block a range covers into one quote', () => {
    const { ed, json } = setup(doc(p('a'), p('b'), p('c')), sel([0, 0], 0, [1, 0], 1))
    ed.commands.toggleBlockquote()
    expect(json()).toEqual(stripIds(doc(q(p('a'), p('b')), p('c'))))
  })

  it('lifts when the caret is inside a quote', () => {
    const { ed, json } = setup(doc(q(p('a'))), caret([0, 0, 0], 1))
    expect(ed.commands.toggleBlockquote()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'))))
    expect(ed.state.selection).toEqual(caret([0, 0], 1))
    expect(ed.isActive('blockquote')).toBe(false)
  })

  it('lifts a middle block out, splitting the quote', () => {
    const { ed, json } = setup(doc(q(p('a'), p('b'), p('c'))), caret([0, 1, 0], 0))
    ed.commands.toggleBlockquote()
    expect(json()).toEqual(stripIds(doc(q(p('a')), p('b'), q(p('c')))))
  })

  it('lifts a selection spanning several blocks of a quote', () => {
    const { ed, json } = setup(doc(q(p('a'), p('b'), p('c'))), sel([0, 0, 0], 0, [0, 1, 0], 1))
    ed.commands.toggleBlockquote()
    expect(json()).toEqual(stripIds(doc(p('a'), p('b'), q(p('c')))))
  })

  it('two carets in one paragraph wrap it once', () => {
    const { ed, json } = setup(doc(p('abc')), carets([[0, 0], 0], [[0, 0], 2]))
    ed.commands.toggleBlockquote()
    expect(json()).toEqual(stripIds(doc(q(p('abc')))))
  })

  it('wraps at every range, each its own quote', () => {
    const { ed, json } = setup(doc(p('a'), p('b'), p('c')), carets([[0, 0], 0], [[2, 0], 0]))
    ed.commands.toggleBlockquote()
    expect(json()).toEqual(stripIds(doc(q(p('a')), p('b'), q(p('c')))))
    expect(ed.state.selection!.ranges).toHaveLength(2)
  })

  it('lifts at every range when all are in quotes', () => {
    const { ed, json } = setup(doc(q(p('a')), p('b'), q(p('c'))), carets([[0, 0, 0], 0], [[2, 0, 0], 0]))
    ed.commands.toggleBlockquote()
    expect(json()).toEqual(stripIds(doc(p('a'), p('b'), p('c'))))
    expect(ed.state.selection!.ranges).toHaveLength(2)
  })

  it('with mixed ranges wraps only the ranges outside a quote (no quote in a quote)', () => {
    const { ed, json } = setup(doc(q(p('a')), p('b')), carets([[0, 0, 0], 0], [[1, 0], 0]))
    ed.commands.toggleBlockquote()
    expect(json()).toEqual(stripIds(doc(q(p('a')), q(p('b')))))
  })

  it('one undo restores doc and selection, redo re-applies', () => {
    const start = sel([1, 0], 0, [1, 0], 1)
    const { ed, json } = setup(doc(p('a'), p('b')), start)
    ed.commands.toggleBlockquote()
    ed.commands.undo()
    expect(json()).toEqual(stripIds(doc(p('a'), p('b'))))
    expect(ed.state.selection).toEqual(start)
    ed.commands.redo()
    expect(json()).toEqual(stripIds(doc(p('a'), q(p('b')))))
  })

  it('can() answers without changing the doc', () => {
    const a = setup(doc(p('a')), caret([0, 0], 0))
    expect(a.ed.can().toggleBlockquote()).toBe(true)
    expect(a.json()).toEqual(stripIds(doc(p('a'))))
    const b = setup(doc(q(p('a'))), caret([0, 0, 0], 0))
    expect(b.ed.can().toggleBlockquote()).toBe(true)
  })

  it('does nothing (false, no ops) where the schema refuses a quote', () => {
    const box = definePlugin({ name: 'box', node: { kind: 'block', content: 'paragraph+' } })
    const ed = createTestEditor({ plugins: [paragraph, blockquote, box], doc: doc(el('box', p('a'))), selection: caret([0, 0, 0], 0) })
    const before = ed.getJSON()
    expect(ed.can().toggleBlockquote()).toBe(false)
    expect(ed.commands.toggleBlockquote()).toBe(false)
    expect(ed.getJSON()).toEqual(before)
  })
})

describe('Mod-Shift-b', () => {
  it('toggles the quote', () => {
    const { ed, json } = setup(doc(p('a')), caret([0, 0], 1))
    expect(ed.runKeymap('Mod-Shift-b')).toBe(true)
    expect(json()).toEqual(stripIds(doc(q(p('a')))))
    expect(ed.runKeymap('Mod-Shift-b')).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'))))
  })
})

describe('input rule "> "', () => {
  it('wraps the paragraph and drops the typed marker; one undo keeps the typed text', () => {
    const { ed, type, json } = setup(doc(p('')), caret([0, 0], 0))
    type('> ')
    expect(json()).toEqual(stripIds(doc(q(p('')))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 0))
    ed.commands.undo()
    expect(json()).toEqual(stripIds(doc(p('> '))))
  })

  it('wraps a paragraph that already has text after the marker position', () => {
    const { type, json } = setup(doc(p('hello')), caret([0, 0], 0))
    type('> ')
    expect(json()).toEqual(stripIds(doc(q(p('hello')))))
  })

  it('does not fire in the middle of a paragraph', () => {
    const { type, json } = setup(doc(p('a')), caret([0, 0], 1))
    type('> ')
    expect(json()).toEqual(stripIds(doc(p('a> '))))
  })
})

describe('core behaviour inside a quote', () => {
  it('Backspace at the start of the first paragraph lifts it out', () => {
    const { ed, json } = setup(doc(q(p('a'), p('b'))), caret([0, 0, 0], 0))
    intent(ed, 'deleteContentBackward')
    expect(json()).toEqual(stripIds(doc(p('a'), q(p('b')))))
  })

  it('Backspace at the start of a later paragraph joins into the previous one', () => {
    const { ed, json } = setup(doc(q(p('a'), p('b'))), caret([0, 1, 0], 0))
    intent(ed, 'deleteContentBackward')
    expect(json()).toEqual(stripIds(doc(q(p('ab')))))
  })

  it('Enter splits inside the quote; Enter in an empty last paragraph exits it', () => {
    const { ed, json } = setup(doc(q(p('ab'))), caret([0, 0, 0], 1))
    intent(ed, 'insertParagraph')
    expect(json()).toEqual(stripIds(doc(q(p('a'), p('b')))))
    intent(ed, 'deleteContentForward')
    expect(json()).toEqual(stripIds(doc(q(p('a'), p('')))))
    intent(ed, 'insertParagraph')
    expect(json()).toEqual(stripIds(doc(q(p('a')), p(''))))
  })
})

describe('paste', () => {
  it('pastes <blockquote> HTML as a quote', () => {
    const { ed, json } = setup(doc(p('')), caret([0, 0], 0))
    paste(ed, { 'text/html': '<blockquote><p>a</p></blockquote>', 'text/plain': 'a' })
    expect(json()).toEqual(stripIds(doc(q(p('a')))))
  })

  it('pastes a two-paragraph quote after a paragraph', () => {
    const { ed, json } = setup(doc(p('x'), p('')), caret([1, 0], 0))
    paste(ed, { 'text/html': '<blockquote><p>a</p><p>b</p></blockquote>' })
    expect(json()).toEqual(stripIds(doc(p('x'), q(p('a'), p('b')))))
  })
})

describe('node type', () => {
  it('is a block container', () => {
    const { ed } = setup(doc(q(p('a'))), caret([0, 0, 0], 0))
    expect((ed.state.doc.children[0] as ElementNode).type).toBe('blockquote')
  })
})
