// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { createSelection } from '@penline/core'
import { paragraph } from '@penline/paragraph'
import { bold } from '@penline/bold'
import { codeBlock } from '@penline/code-block'
import { lists } from '@penline/list'
import { italic } from '../src/index'

const p = (...children: ReturnType<typeof txt>[]) => el('paragraph', ...children)
const setup = (content: ReturnType<typeof doc>, selection?: ReturnType<typeof sel>) =>
  createTestEditor({ plugins: [paragraph, bold, italic], doc: content, selection })

describe('italic plugin', () => {
  it('toggleItalic on a range italicizes then removes', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    expect(ed.commands.toggleItalic()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('a'), txt('bc', 'italic'), txt('d')))))
    expect(ed.commands.toggleItalic()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('abcd')))))
  })

  it('setItalic and unsetItalic', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    ed.commands.setItalic()
    expect(ed.isActive('italic')).toBe(true)
    ed.commands.unsetItalic()
    expect(ed.isActive('italic')).toBe(false)
  })

  it('Ctrl-i toggles italic', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 0, [0, 0], 4))
    expect(ed.runKeymap('Ctrl-i')).toBe(true)
    expect(ed.getHTML()).toBe('<p><em>abcd</em></p>')
  })

  it('formatItalic input intent toggles italic', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 0, [0, 0], 2))
    expect(ed.handleIntent({ inputType: 'formatItalic', data: null, range: null })).toBe(true)
    expect(ed.getHTML()).toBe('<p><em>ab</em>cd</p>')
  })

  it('at a caret, toggling stores the mark for the next typed text', () => {
    const ed = setup(doc(p(txt('ab'))), sel([0, 0], 2))
    ed.commands.toggleItalic()
    expect(ed.isActive('italic')).toBe(true)
    ed.handleIntent({ inputType: 'insertText', data: 'c', range: null })
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('ab'), txt('c', 'italic')))))
  })

  it('serializes to <em>', () => {
    const ed = createTestEditor({ plugins: [paragraph, italic], doc: doc(p(txt('x', 'italic'))) })
    expect(ed.getHTML()).toBe('<p><em>x</em></p>')
  })

  it('parses <em>, <i> and italic font-style spans', () => {
    const html = '<p><em>a</em><i>b</i><span style="font-style:italic">c</span><span style="font-style:oblique">d</span></p>'
    const ed = createTestEditor({ plugins: [paragraph, italic], content: html })
    expect(ed.getHTML()).toBe('<p><em>abcd</em></p>')
  })

  it('does not treat font-style: normal as italic, also on <i> and <em>', () => {
    const ed = createTestEditor({
      plugins: [paragraph, italic],
      content: '<p><i style="font-style:normal">a</i><em style="font-style: normal">b</em><span style="font-style:normal">c</span></p>',
    })
    expect(ed.getHTML()).toBe('<p>abc</p>')
  })

  it('toggleItalic acts on every selection range', () => {
    const range = (from: number, to: number) => ({ anchor: { path: [0, 0], offset: from }, focus: { path: [0, 0], offset: to } })
    const ed = setup(doc(p(txt('abcdef'))), createSelection([range(1, 2), range(4, 5)]))
    expect(ed.commands.toggleItalic()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(
      stripIds(doc(p(txt('a'), txt('b', 'italic'), txt('cd'), txt('e', 'italic'), txt('f')))),
    )
    expect(ed.commands.toggleItalic()).toBe(true)
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('abcdef')))))
  })

  it('undo restores the text, the marks and the selection', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    const before = ed.state.selection
    ed.commands.toggleItalic()
    ed.commands.undo()
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('abcd')))))
    expect(ed.state.selection).toEqual(before)
  })

  it('nests with bold in registration order and round-trips', () => {
    const html = '<p><strong><em>both</em></strong></p>'
    const ed = createTestEditor({ plugins: [paragraph, bold, italic], content: html })
    expect(ed.getHTML()).toBe(html)
    // The reverse input nests the same way: the order is the registration order.
    const rev = createTestEditor({ plugins: [paragraph, bold, italic], content: '<p><em><strong>both</strong></em></p>' })
    expect(rev.getHTML()).toBe(html)
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('both', 'bold', 'italic')))))
  })
})

describe('italic HTMLAttributes', () => {
  const html = '<p>a<em>b</em>c</p>'

  it('configure() adds attributes to <em> in getHTML and in the live DOM', () => {
    const ed = createTestEditor({ plugins: [paragraph, italic.configure({ HTMLAttributes: { class: 'i' } })], content: html })
    expect(ed.getHTML()).toBe('<p>a<em class="i">b</em>c</p>')
    const root = document.createElement('div')
    ed.mount(root)
    expect(root.querySelector('em')?.getAttribute('class')).toBe('i')
  })

  it('setPluginOptions updates already-rendered leaves', () => {
    const ed = createTestEditor({ plugins: [paragraph, italic], content: html })
    const root = document.createElement('div')
    ed.mount(root)
    ed.setPluginOptions('italic', { HTMLAttributes: { class: 'c' } })
    expect(root.querySelector('em')?.getAttribute('class')).toBe('c')
  })
})

describe('italic commands without a selection', () => {
  it('report that they did nothing', () => {
    const ed = setup(doc(p(txt('ab'))))
    const tr = ed.createTransaction()
    tr.setSelection(null)
    ed.dispatch(tr)
    expect(ed.can().toggleItalic()).toBe(false)
    expect(ed.commands.toggleItalic()).toBe(false)
    expect(ed.commands.setItalic()).toBe(false)
    expect(ed.commands.unsetItalic()).toBe(false)
  })
})

describe('italic input rules', () => {
  const typed = (s: string, content = doc(p(txt('')))) => {
    const ed = createTestEditor({ plugins: [paragraph, bold, italic, ...lists, codeBlock], doc: content })
    for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
    return ed
  }

  it('*text* italicizes and drops the markers', () => {
    const ed = typed('say *hi*')
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(txt('say '), txt('hi', 'italic')))))
  })

  it('_text_ italicizes', () => {
    expect(typed('say _hi_').getHTML()).toBe('<p>say <em>hi</em></p>')
  })

  it('typing continues without italic after the rule', () => {
    expect(typed('*hi* there').getHTML()).toBe('<p><em>hi</em> there</p>')
  })

  it('one undo reverts the rule and keeps the typed text', () => {
    const ed = typed('*hi*')
    ed.commands.undo()
    expect(ed.getHTML()).toBe('<p>*hi*</p>')
  })

  it('does not fire on spaces inside the markers, intraword markers or empty text', () => {
    expect(typed('* hi*').getHTML()).not.toContain('<em>')
    expect(typed('*hi *').getHTML()).not.toContain('<em>')
    expect(typed('snake_case_').getHTML()).toBe('<p>snake_case_</p>')
    expect(typed('2*3*').getHTML()).toBe('<p>2*3*</p>')
    expect(typed('**').getHTML()).toBe('<p>**</p>')
    // A non-ASCII letter before the opening marker counts as a word character too.
    expect(typed('café*x*').getHTML()).toBe('<p>café*x*</p>')
    expect(typed('là_x_').getHTML()).toBe('<p>là_x_</p>')
    // Punctuation before the marker is fine.
    expect(typed('(*x*)').getHTML()).toBe('<p>(<em>x</em>)</p>')
  })

  it('does not clash with the bullet list rule at a line start', () => {
    expect(typed('* ').getJSON().children[0]).toMatchObject({ type: 'bulletList' })
    expect(typed('* a*').getHTML()).not.toContain('<em>')
  })

  it('does not fire while typing **bold** (a star after a star never opens an italic)', () => {
    expect(typed('**bold**').getHTML()).toBe('<p>**bold**</p>')
  })

  it('works across differently marked texts in the same block', () => {
    const ed = typed('*a ')
    ed.commands.toggleBold()
    for (const ch of 'b') ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
    ed.commands.toggleBold()
    for (const ch of ' c*') ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
    expect(stripIds(ed.getJSON())).toEqual(
      stripIds(doc(p(txt('a ', 'italic'), txt('b', 'bold', 'italic'), txt(' c', 'italic')))),
    )
  })

  it('does nothing in a code block', () => {
    const ed = typed('*hi*', doc(el('codeBlock', txt(''))))
    expect(ed.getHTML()).not.toContain('<em>')
    expect(ed.getHTML()).toContain('*hi*')
  })
})
