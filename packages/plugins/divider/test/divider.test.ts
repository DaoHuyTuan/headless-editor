// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { createSelection, isNodeSelection, nodeSelection } from '@penline/core'
import type { Doc, ElementNode, Selection } from '@penline/core'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { divider } from '../src/index'

const p = (s = '') => el('paragraph', txt(s))
const hr = (): ElementNode => ({ id: 'hr', type: 'divider', data: {} })
const caret = (path: number[], offset: number): Selection => sel(path, offset)

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

function setup(content: Doc, selection: Selection, plugin = divider) {
  const ed = createTestEditor({ plugins: [paragraph, plugin], doc: content, selection })
  const type = (s: string) => {
    for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
  }
  return { ed, type, json: () => stripIds(ed.getJSON()) as Doc }
}
const types = (d: Doc) => d.children.map((c) => c.type)
const intent = (ed: ReturnType<typeof setup>['ed'], inputType: string) => ed.handleIntent({ inputType, data: null, range: null })

describe('divider HTML', () => {
  it('renders <hr>, merging HTMLAttributes', () => {
    const { ed } = setup(doc(hr()), caret([0], 0), divider.configure({ HTMLAttributes: { class: 'rule' } }))
    expect(ed.getHTML()).toBe('<hr class="rule">')
  })

  it('parses <hr> between paragraphs', () => {
    const ed = createTestEditor({ plugins: [paragraph, divider], content: '<p>a</p><hr><p>b</p>' })
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p('a'), hr(), p('b'))))
  })

  it('without the plugin <hr> is not a divider', () => {
    const ed = createTestEditor({ plugins: [paragraph], content: '<p>a</p><hr><p>b</p>' })
    expect(JSON.stringify(ed.getJSON())).not.toContain('divider')
  })
})

describe('insertDivider', () => {
  it('inserts after the caret block and puts the caret in a textblock created after it', () => {
    const { ed, json } = setup(doc(p('ab')), caret([0, 0], 1))
    expect(ed.commands.insertDivider()).toBe(true)
    expect(types(json())).toEqual(['paragraph', 'divider', 'paragraph'])
    expect(ed.state.selection).toEqual(caret([2, 0], 0))
  })

  it('uses the next paragraph when there is one', () => {
    const { ed, json } = setup(doc(p('a'), p('b')), caret([0, 0], 1))
    expect(ed.commands.insertDivider()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'), hr(), p('b'))))
    expect(ed.state.selection).toEqual(caret([2, 0], 0))
  })

  it('replaces an empty paragraph', () => {
    const { ed, json } = setup(doc(p('a'), p(), p('c')), caret([1, 0], 0))
    expect(ed.commands.insertDivider()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'), hr(), p('c'))))
  })

  it('inserts at every range', () => {
    const at = (i: number) => ({ anchor: { path: [i, 0], offset: 0 }, focus: { path: [i, 0], offset: 0 } })
    const { ed, json } = setup(doc(p('a'), p('b'), p('c')), createSelection([at(0), at(2)], 0))
    expect(ed.commands.insertDivider()).toBe(true)
    expect(types(json()).filter((t) => t === 'divider')).toHaveLength(2)
  })

  it('one undo restores doc and selection, redo re-applies', () => {
    const start = caret([0, 0], 1)
    const { ed, json } = setup(doc(p('ab')), start)
    ed.commands.insertDivider()
    ed.commands.undo()
    expect(json()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.state.selection).toEqual(start)
    ed.commands.redo()
    expect(types(json())).toEqual(['paragraph', 'divider', 'paragraph'])
  })

  it('can() answers without changing the doc', () => {
    const { ed, json } = setup(doc(p('a')), caret([0, 0], 0))
    expect(ed.can().insertDivider()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'))))
  })
})

describe('input rules', () => {
  it.each(['---', '***', '___'])('%s in an empty paragraph becomes a divider', (marker) => {
    const { ed, type, json } = setup(doc(p('a'), p()), caret([1, 0], 0))
    type(marker)
    expect(types(json())).toEqual(['paragraph', 'divider', 'paragraph'])
    expect(ed.state.selection).toEqual(caret([2, 0], 0))
  })

  it('one undo reverts the rule but keeps the typed text', () => {
    const { ed, type, json } = setup(doc(p()), caret([0, 0], 0))
    type('---')
    ed.commands.undo()
    expect(json()).toEqual(stripIds(doc(p('---'))))
  })

  it('does not fire after text, or with only two characters', () => {
    const a = setup(doc(p('x')), caret([0, 0], 1))
    a.type('---')
    expect(a.json()).toEqual(stripIds(doc(p('x---'))))
    const b = setup(doc(p()), caret([0, 0], 0))
    b.type('--')
    expect(b.json()).toEqual(stripIds(doc(p('--'))))
  })

  it('does not fire when text follows the caret', () => {
    const { type, json } = setup(doc(p('z')), caret([0, 0], 0))
    type('---')
    expect(json()).toEqual(stripIds(doc(p('---z'))))
  })
})

describe('node selection', () => {
  function selected() {
    const s = setup(doc(p('a'), hr(), p('b')), caret([0, 0], 0))
    const tr = s.ed.createTransaction()
    tr.setSelection(nodeSelection(tr.doc, s.ed.registry, [1]))
    s.ed.dispatch(tr)
    expect(isNodeSelection(s.ed.state.selection!)).toBe(true)
    return s
  }

  it('Backspace removes a node-selected divider', () => {
    const { ed, json } = selected()
    intent(ed, 'deleteContentBackward')
    expect(types(json())).not.toContain('divider')
  })

  it('Delete removes it too', () => {
    const { ed, json } = selected()
    intent(ed, 'deleteContentForward')
    expect(types(json())).not.toContain('divider')
  })
})

describe('paste', () => {
  it('pasting <hr> html inserts a divider', () => {
    const { ed, json } = setup(doc(p('a')), caret([0, 0], 1))
    ed.handleIntent({
      inputType: 'insertFromPaste',
      data: null,
      range: null,
      dataTransfer: { getData: (t: string) => (t === 'text/html' ? '<p>x</p><hr><p>y</p>' : '') } as unknown as DataTransfer,
    })
    expect(types(json())).toContain('divider')
  })
})
