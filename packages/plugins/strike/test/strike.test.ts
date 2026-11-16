// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { createSelection } from '@penline/core'
import { paragraph } from '@penline/paragraph'
import { bold } from '@penline/bold'
import { italic } from '@penline/italic'
import { codeBlock } from '@penline/code-block'
import { strike } from '../src/index'

const p = (...children: ReturnType<typeof txt>[]) => el('paragraph', ...children)
const setup = (content: ReturnType<typeof doc>, selection?: ReturnType<typeof sel>) =>
  createTestEditor({ plugins: [paragraph, bold, italic, strike], doc: content, selection })

describe('strike plugin', () => {
  it('toggleStrike on a range strikes then removes', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    expect(ed.commands.toggleStrike()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('a'), txt('bc', 'strike'), txt('d')))))
    expect(ed.commands.toggleStrike()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('abcd')))))
  })

  it('setStrike and unsetStrike', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    ed.commands.setStrike()
    expect(ed.isActive('strike')).toBe(true)
    ed.commands.unsetStrike()
    expect(ed.isActive('strike')).toBe(false)
  })

  it('Ctrl-Shift-s toggles strike', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 0, [0, 0], 4))
    expect(ed.runKeymap('Ctrl-Shift-s')).toBe(true)
    expect(ed.getHTML()).toBe('<p><s>abcd</s></p>')
  })

  it('Ctrl-Shift-x toggles strike too', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 0, [0, 0], 4))
    expect(ed.runKeymap('Ctrl-Shift-x')).toBe(true)
    expect(ed.getHTML()).toBe('<p><s>abcd</s></p>')
  })

  it('formatStrikeThrough input intent toggles strike', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 0, [0, 0], 2))
    expect(ed.handleIntent({ inputType: 'formatStrikeThrough', data: null, range: null })).toBe(true)
    expect(ed.getHTML()).toBe('<p><s>ab</s>cd</p>')
  })

  it('at a caret, toggling stores the mark for the next typed text', () => {
    const ed = setup(doc(p(txt('ab'))), sel([0, 0], 2))
    ed.commands.toggleStrike()
    expect(ed.isActive('strike')).toBe(true)
    ed.handleIntent({ inputType: 'insertText', data: 'c', range: null })
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('ab'), txt('c', 'strike')))))
  })

  it('serializes to <s>', () => {
    const ed = createTestEditor({ plugins: [paragraph, strike], doc: doc(p(txt('x', 'strike'))) })
    expect(ed.getHTML()).toBe('<p><s>x</s></p>')
  })

  it('parses <s>, <del>, <strike> and line-through spans', () => {
    const html =
      '<p><s>a</s><del>b</del><strike>c</strike><span style="text-decoration:line-through">d</span>' +
      '<span style="text-decoration: underline line-through">e</span><span style="text-decoration-line:line-through">f</span></p>'
    const ed = createTestEditor({ plugins: [paragraph, strike], content: html })
    expect(ed.getHTML()).toBe('<p><s>abcdef</s></p>')
  })

  it('does not treat other text decorations as strike', () => {
    const ed = createTestEditor({
      plugins: [paragraph, strike],
      content: '<p><span style="text-decoration:underline">a</span><span style="text-decoration:none">b</span></p>',
    })
    expect(ed.getHTML()).toBe('<p>ab</p>')
  })

  it('toggleStrike acts on every selection range', () => {
    const range = (from: number, to: number) => ({ anchor: { path: [0, 0], offset: from }, focus: { path: [0, 0], offset: to } })
    const ed = setup(doc(p(txt('abcdef'))), createSelection([range(1, 2), range(4, 5)]))
    expect(ed.commands.toggleStrike()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(
      stripIds(doc(p(txt('a'), txt('b', 'strike'), txt('cd'), txt('e', 'strike'), txt('f')))),
    )
    expect(ed.commands.toggleStrike()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('abcdef')))))
  })

  it('undo restores the text, the marks and the selection', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    const before = ed.state.selection
    ed.commands.toggleStrike()
    ed.commands.undo()
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('abcd')))))
    expect(ed.state.selection).toEqual(before)
  })

  it('nests <strong><em><s> in registration order and round-trips', () => {
    const html = '<p><strong><em><s>all</s></em></strong></p>'
    const loaded = createTestEditor({ plugins: [paragraph, bold, italic, strike], content: html })
    expect(loaded.getHTML()).toBe(html)
    expect(stripIds(loaded.getJSON())).toEqual(stripIds(doc(p(txt('all', 'bold', 'italic', 'strike')))))
    const scrambled = createTestEditor({
      plugins: [paragraph, bold, italic, strike],
      content: '<p><s><em><strong>all</strong></em></s></p>',
    })
    expect(scrambled.getHTML()).toBe(html)
    // The output parses back to the same document.
    const again = createTestEditor({ plugins: [paragraph, bold, italic, strike], content: loaded.getHTML() })
    expect(stripIds(again.getJSON())).toEqual(stripIds(loaded.getJSON()))
  })
})

describe('strike HTMLAttributes', () => {
  const html = '<p>a<s>b</s>c</p>'

  it('configure() adds attributes to <s> in getHTML and in the live DOM', () => {
    const ed = createTestEditor({ plugins: [paragraph, strike.configure({ HTMLAttributes: { class: 'x' } })], content: html })
    expect(ed.getHTML()).toBe('<p>a<s class="x">b</s>c</p>')
    const root = document.createElement('div')
    ed.mount(root)
    expect(root.querySelector('s')?.getAttribute('class')).toBe('x')
  })

  it('setPluginOptions updates already-rendered leaves', () => {
    const ed = createTestEditor({ plugins: [paragraph, strike], content: html })
    const root = document.createElement('div')
    ed.mount(root)
    ed.setPluginOptions('strike', { HTMLAttributes: { class: 'c' } })
    expect(root.querySelector('s')?.getAttribute('class')).toBe('c')
  })
})

describe('strike commands without a selection', () => {
  it('report that they did nothing', () => {
    const ed = setup(doc(p(txt('ab'))))
    const tr = ed.createTransaction()
    tr.setSelection(null)
    ed.dispatch(tr)
    expect(ed.can().toggleStrike()).toBe(false)
    expect(ed.commands.toggleStrike()).toBe(false)
    expect(ed.commands.setStrike()).toBe(false)
    expect(ed.commands.unsetStrike()).toBe(false)
  })
})

describe('strike input rule', () => {
  const typed = (s: string, content = doc(p(txt('')))) => {
    const ed = createTestEditor({ plugins: [paragraph, bold, italic, strike, codeBlock], doc: content })
    for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
    return ed
  }

  it('~~text~~ strikes and drops the markers', () => {
    const ed = typed('so ~~gone~~')
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('so '), txt('gone', 'strike')))))
  })

  it('typing continues without strike after the rule', () => {
    expect(typed('~~a~~ b').getHTML()).toBe('<p><s>a</s> b</p>')
  })

  it('one undo reverts the rule and keeps the typed text', () => {
    const ed = typed('~~a~~')
    ed.commands.undo()
    expect(ed.getHTML()).toBe('<p>~~a~~</p>')
  })

  it('does not fire on a single tilde, spaces inside, or three tildes', () => {
    expect(typed('~a~').getHTML()).toBe('<p>~a~</p>')
    expect(typed('~~ a~~').getHTML()).not.toContain('<s>')
    expect(typed('~~a ~~').getHTML()).not.toContain('<s>')
    expect(typed('~~~a~~').getHTML()).not.toContain('<s>')
  })

  it('works next to the italic rule in the same block', () => {
    const ed = typed('~~a~~ *b*')
    expect(ed.getHTML()).toBe('<p><s>a</s> <em>b</em></p>')
  })

  it('does nothing in a code block', () => {
    const ed = typed('~~a~~', doc(el('codeBlock', txt(''))))
    expect(ed.getHTML()).not.toContain('<s>')
    expect(ed.getHTML()).toContain('~~a~~')
  })
})
