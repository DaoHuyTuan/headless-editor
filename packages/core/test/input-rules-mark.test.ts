// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { definePlugin } from '../src/plugin/define'
import { markInputRule } from '../src/index'
import { createSelection } from '../src/model/selection'
import type { Doc, Selection } from '../src/model/types'
import { createTestEditor, doc, el, sel, stripIds, txt } from '../src/testing/index'
import { testBold, testParagraph } from './fixtures'

const em = definePlugin({
  name: 'em',
  mark: { render: () => ({ tag: 'em' }) },
  inputRules: [{ match: /(?<![*\p{L}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u, handler: markInputRule('em', 1) }],
})
const del = definePlugin({
  name: 'del',
  mark: { render: () => ({ tag: 's' }) },
  inputRules: [{ match: /(?<!~)~~([^~\s](?:[^~]*[^~\s])?)~~$/, handler: markInputRule('del', 2) }],
})
// A textblock that allows no marks at all (not the `text` alias: an explicit empty mark list).
const plain = definePlugin({ name: 'plain', node: { kind: 'block', content: 'inline', marks: '' } })

const p = (...c: ReturnType<typeof txt>[]) => el('paragraph', ...c)
const at = (path: number[], offset: number) => ({ anchor: { path, offset }, focus: { path, offset } })

function setup(content: Doc = doc(p(txt(''))), selection: Selection = sel([0, 0], 0)) {
  const ed = createTestEditor({ plugins: [testParagraph, testBold, em, del, plain], doc: content, selection })
  const type = (s: string) => {
    for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
  }
  return { ed, type, json: () => stripIds(ed.getJSON()) }
}

describe('markInputRule', () => {
  it('drops both markers and marks the text between them', () => {
    const { type, json } = setup()
    type('say *hi*')
    expect(json()).toEqual(stripIds(doc(p(txt('say '), txt('hi', 'em')))))
  })

  it('a two-character marker works the same', () => {
    const { type, json } = setup()
    type('a ~~gone~~')
    expect(json()).toEqual(stripIds(doc(p(txt('a '), txt('gone', 'del')))))
  })

  it('leaves the caret after the marked text and typing goes on plain', () => {
    const { ed, type, json } = setup()
    type('*hi*')
    expect(ed.state.selection).toEqual(sel([0, 0], 2))
    expect(ed.state.storedMarks).toEqual([])
    type(' there')
    expect(json()).toEqual(stripIds(doc(p(txt('hi', 'em'), txt(' there')))))
  })

  it('works across differently marked sibling texts', () => {
    const { ed, type, json } = setup(doc(p(txt(''))))
    type('*a ')
    const tr = ed.createTransaction()
    tr.toggleMark('bold')
    ed.dispatch(tr)
    type('b')
    const tr2 = ed.createTransaction()
    tr2.toggleMark('bold')
    ed.dispatch(tr2)
    type(' c*')
    expect(json()).toEqual(
      stripIds(doc(p(txt('a ', 'em'), txt('b', 'bold', 'em'), txt(' c', 'em')))),
    )
  })

  it('one undo reverts the rule and keeps the typed text; redo applies it again', () => {
    const { ed, type, json } = setup()
    type('*hi*')
    ed.commands.undo()
    expect(json()).toEqual(stripIds(doc(p(txt('*hi*')))))
    expect(ed.state.selection).toEqual(sel([0, 0], 4))
    ed.commands.redo()
    expect(json()).toEqual(stripIds(doc(p(txt('hi', 'em')))))
  })

  it('does not fire for text that does not match (spaces inside, a letter or digit before, a doubled marker)', () => {
    for (const s of ['* hi*', '*hi *', 'café*x*', 'là*x*', '2*3*', '**']) {
      const { ed, type } = setup()
      type(s)
      expect(ed.getHTML(), s).toBe(`<p>${s}</p>`)
    }
  })

  it('deletes nothing when the block allows no marks', () => {
    const { ed, type } = setup(doc(el('plain', txt(''))))
    type('*hi*')
    expect(ed.getHTML()).not.toContain('<em>')
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(el('plain', txt('*hi*')))))
  })

  it('deletes nothing when an inline atom sits between the marker and the caret run', () => {
    const chip = definePlugin({ name: 'chip', node: { kind: 'inline', atom: true } })
    const ed = createTestEditor({
      plugins: [testParagraph, em, chip],
      doc: doc(p(txt('*a'), { type: 'chip', data: {}, id: 'c1' } as never, txt('b'))),
      selection: sel([0, 2], 1),
    })
    ed.handleIntent({ inputType: 'insertText', data: '*', range: null })
    expect(ed.getHTML()).not.toContain('<em>')
  })

  describe('with several carets', () => {
    it('fires at every caret in one rule step, one undo reverts all', () => {
      const { ed, type, json } = setup(doc(p(txt('')), p(txt(''))), createSelection([at([0, 0], 0), at([1, 0], 0)]))
      type('*hi*')
      expect(json()).toEqual(stripIds(doc(p(txt('hi', 'em')), p(txt('hi', 'em')))))
      expect(ed.state.selection).toEqual(createSelection([at([0, 0], 2), at([1, 0], 2)]))
      ed.commands.undo()
      expect(json()).toEqual(stripIds(doc(p(txt('*hi*')), p(txt('*hi*')))))
    })

    it('fires only at the caret whose text matches; the other is untouched', () => {
      const { ed, type, json } = setup(doc(p(txt('')), p(txt('x'))), createSelection([at([0, 0], 0), at([1, 0], 1)]))
      type('*hi*')
      // `x*hi*`: a letter before the opening marker, so the second caret's text stays as typed.
      expect(json()).toEqual(stripIds(doc(p(txt('hi', 'em')), p(txt('x*hi*')))))
      expect(ed.state.selection).toEqual(createSelection([at([0, 0], 2), at([1, 0], 5)]))
    })
  })
})
