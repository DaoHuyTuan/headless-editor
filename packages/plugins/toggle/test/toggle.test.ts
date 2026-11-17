// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { createSelection, definePlugin, mainRange, type Doc, type Node, type Selection, type SelectionRange } from '@penline/core'
import { createTestEditor, doc, el, sel, txt } from '@penline/core/testing'
import { bold } from '@penline/bold'
import { codeBlock } from '@penline/code-block'
import { paragraph } from '@penline/paragraph'
import { blockquote } from '@penline/blockquote'
import { lists } from '@penline/list'
import { toggle, toggleBody, togglePlugins, toggleSummary } from '../src/index'

const p = (s = '', ...marks: string[]) => el('paragraph', txt(s, ...marks))
/** A toggle (open unless `open` is false) with a summary text and body blocks (an empty paragraph by default). */
const tg = (summary: string | Node, blocks: Node[] = [p('')], open = true) =>
  el('toggle', { open }, el('toggleSummary', typeof summary === 'string' ? txt(summary) : summary), el('toggleBody', ...blocks))
const code = (s: string) => el('codeBlock', { language: 'plaintext' }, txt(s))
/** A list item that must start with a paragraph (a container that does not accept a toggle first). */
const item = definePlugin({ name: 'item', node: { kind: 'block', content: 'paragraph block*', group: [] } })
const list = definePlugin({ name: 'list', node: { kind: 'block', content: 'item+' } })

const caret = (path: number[], offset: number): Selection => sel(path, offset)
const range = (path: number[], offset: number): SelectionRange => ({ anchor: { path, offset }, focus: { path, offset } })
const carets = (...ranges: SelectionRange[]): Selection => createSelection(ranges, 0)

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

function setup(content: Doc, selection: Selection = caret([0, 0], 0)) {
  return createTestEditor({ plugins: [paragraph, bold, codeBlock, item, list, ...togglePlugins], doc: content, selection })
}
type Ed = ReturnType<typeof setup>

/** A compact picture of a node: `type(children)`, texts quoted, `[closed]` on a closed toggle, `*` on bold texts. */
function show(node: Node): string {
  if ('text' in node) return JSON.stringify(node.text) + (node.marks.some((m) => m.type === 'bold') ? '*' : '')
  const closed = node.type === 'toggle' && node.data.open === false ? '[closed]' : ''
  return `${node.type}${closed}(${(node.children ?? []).map(show).join(', ')})`
}
const shape = (ed: Ed) => ed.state.doc.children.map((n) => show(n as Node))
const view = (d: Doc) => d.children.map(show)

/** Types `s` one character at a time through the insertText intent (input rules run). */
const type = (ed: Ed, s: string) => {
  for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
}

/** Runs `act`, checks it changed the doc, then that one undo restores the doc and the selection. */
function expectUndo(ed: Ed, act: () => unknown) {
  const before = { doc: shape(ed), selection: ed.state.selection }
  act()
  expect(shape(ed)).not.toEqual(before.doc)
  expect(ed.commands.undo()).toBe(true)
  expect(shape(ed)).toEqual(before.doc)
  expect(ed.state.selection).toEqual(before.selection)
}

describe('setCodeBlock (@penline/code-block) in a toggle', () => {
  it('is refused in the summary (a code block cannot stand there): can() false, no change', () => {
    const ed = setup(doc(tg('title', [p('body')])), caret([0, 0, 0], 2))
    const before = shape(ed)
    expect(ed.can().setCodeBlock()).toBe(false)
    expect(ed.commands.setCodeBlock()).toBe(false)
    expect(shape(ed)).toEqual(before)
  })

  it('converts a paragraph of the body', () => {
    const ed = setup(doc(tg('title', [p('body')])), caret([0, 1, 0, 0], 1))
    expect(ed.can().setCodeBlock()).toBe(true)
    expect(ed.commands.setCodeBlock()).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("title"), toggleBody(codeBlock("body")))'])
  })

  it('is refused likewise in the paragraph a container requires first (`paragraph block*`)', () => {
    const ed = setup(doc(el('list', el('item', p('a')))), caret([0, 0, 0, 0], 1))
    expect(ed.can().setCodeBlock()).toBe(false)
  })
})

describe('schema', () => {
  it('declares the three node types', () => {
    expect(togglePlugins.map((pl) => pl.name)).toEqual(['toggle', 'toggleSummary', 'toggleBody'])
    expect([toggle.name, toggleSummary.name, toggleBody.name]).toEqual(['toggle', 'toggleSummary', 'toggleBody'])
  })

  it('creates an open toggle with an empty summary and an empty paragraph in the body', () => {
    const ed = setup(doc(p('')))
    const node = ed.registry.createAndFill('toggle')!
    expect(show(node)).toBe('toggle(toggleSummary(""), toggleBody(paragraph("")))')
    expect(node.data).toEqual({ open: true })
    expect(ed.registry.isTextblock('toggleSummary')).toBe(true)
    expect(ed.registry.isTextblock('toggle')).toBe(false)
  })

  it('keeps the summary and the body out of the block group', () => {
    // A body at the root is not a block (the root cannot hold it, nor wrap it into a toggle, which
    // needs a summary first): normalization unwraps it, keeping its blocks.
    const ed = setup(doc(el('toggleBody', p('x'))))
    expect(shape(ed)).toEqual(['paragraph("x")'])
  })

  it('renders <details>, <summary> and the body div', () => {
    const ed = setup(doc(tg('S', [p('b')]), tg('C', [p('c')], false)))
    expect(ed.getHTML()).toBe(
      '<details open=""><summary>S</summary><div data-toggle-body=""><p>b</p></div></details>' +
        '<details><summary>C</summary><div data-toggle-body=""><p>c</p></div></details>',
    )
  })

  it('round-trips its own HTML', () => {
    const ed = setup(doc(tg('S', [p('a'), tg('inner', [p('b')], false)]), p('after')))
    const before = shape(ed)
    ed.setContent(ed.getHTML())
    expect(shape(ed)).toEqual(before)
  })

  it('parses <details> from other apps: every block after the summary goes in one body', () => {
    const ed = setup(doc(p('')))
    ed.setContent('<details><summary>Title</summary><p>a</p><p>b</p></details><p>after</p>')
    expect(shape(ed)).toEqual([
      'toggle[closed](toggleSummary("Title"), toggleBody(paragraph("a"), paragraph("b")))',
      'paragraph("after")',
    ])
  })

  it('parses blocks around a body <div> into that one body, in order (the core content rule)', () => {
    const ed = setup(doc(p('')))
    ed.setContent('<details open><summary>T</summary><p>a</p><div data-toggle-body><p>b</p></div><p>c</p></details>')
    expect(shape(ed)).toEqual(['toggle(toggleSummary("T"), toggleBody(paragraph("a"), paragraph("b"), paragraph("c")))'])
  })

  it('parses loose text in <details> into a body paragraph', () => {
    const ed = setup(doc(p('')))
    ed.setContent('<details open><summary>T</summary>loose <b>text</b></details>')
    expect(shape(ed)).toEqual(['toggle(toggleSummary("T"), toggleBody(paragraph("loose ", "text"*)))'])
  })

  it('gives a <details> without content an empty body', () => {
    const ed = setup(doc(p('')))
    ed.setContent('<details open><summary>T</summary></details>')
    expect(shape(ed)).toEqual(['toggle(toggleSummary("T"), toggleBody(paragraph("")))'])
  })

  it('repairs an invalid open value as open', () => {
    const ed = setup({ type: 'doc', children: [{ ...tg('S'), data: { open: 'yes' } }] } as unknown as Doc)
    expect(ed.state.doc.children[0]!.data).toEqual({ open: true })
  })
})

describe('wrapInToggle', () => {
  it('turns the paragraph into a toggle: the summary holds its content, the body an empty paragraph', () => {
    const ed = setup(doc(p('ab', 'bold'), p('c')), caret([0, 0], 1))
    expect(ed.can().wrapInToggle()).toBe(true)
    expect(ed.commands.wrapInToggle()).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("ab"*), toggleBody(paragraph("")))', 'paragraph("c")'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 1))
  })

  it('works at every range, once per paragraph', () => {
    const ed = setup(doc(p('ab'), p('c'), p('d')), carets(range([0, 0], 0), range([0, 0], 2), range([2, 0], 1)))
    expect(ed.commands.wrapInToggle()).toBe(true)
    expect(shape(ed)).toEqual([
      'toggle(toggleSummary("ab"), toggleBody(paragraph("")))',
      'paragraph("c")',
      'toggle(toggleSummary("d"), toggleBody(paragraph("")))',
    ])
    expect(ed.state.selection!.ranges).toEqual([range([0, 0, 0], 0), range([0, 0, 0], 2), range([2, 0, 0], 1)])
  })

  it('nests a toggle in a toggle body', () => {
    const ed = setup(doc(tg('S', [p('x')])), caret([0, 1, 0, 0], 0))
    expect(ed.commands.wrapInToggle()).toBe(true)
    expect(shape(ed)).toEqual([
      'toggle(toggleSummary("S"), toggleBody(toggle(toggleSummary("x"), toggleBody(paragraph("")))))',
    ])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0, 0], 0))
  })

  it('does nothing where a toggle cannot go or for a text-only block', () => {
    for (const [content, at] of [
      [doc(tg('S')), caret([0, 0, 0], 0)], // a summary: the toggle does not accept a toggle there
      [doc(el('list', el('item', p('a')))), caret([0, 0, 0, 0], 0)], // an item's first paragraph
      [doc(code('x')), caret([0, 0], 0)],
    ] as const) {
      const ed = setup(content, at)
      const before = ed.state
      expect(ed.can().wrapInToggle()).toBe(false)
      expect(ed.commands.wrapInToggle()).toBe(false)
      expect(ed.state).toBe(before)
    }
  })

  it('skips a range spanning blocks', () => {
    const ed = setup(doc(p('a'), p('b')), sel([0, 0], 0, [1, 0], 1))
    expect(ed.commands.wrapInToggle()).toBe(false)
  })

  it('is one undo step', () => {
    const ed = setup(doc(p('ab')), caret([0, 0], 1))
    expectUndo(ed, () => ed.commands.wrapInToggle())
  })
})

describe('insertToggle', () => {
  it('replaces an empty paragraph with an empty toggle, caret in the summary', () => {
    const ed = setup(doc(p('a'), p('')), caret([1, 0], 0))
    expect(ed.commands.insertToggle()).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("a")', 'toggle(toggleSummary(""), toggleBody(paragraph("")))'])
    expect(ed.state.selection).toEqual(caret([1, 0, 0], 0))
  })

  it('inserts after a non-empty paragraph, at every caret', () => {
    const ed = setup(doc(p('a'), p('b')), carets(range([0, 0], 1), range([1, 0], 1)))
    expect(ed.commands.insertToggle()).toBe(true)
    expect(shape(ed)).toEqual([
      'paragraph("a")',
      'toggle(toggleSummary(""), toggleBody(paragraph("")))',
      'paragraph("b")',
      'toggle(toggleSummary(""), toggleBody(paragraph("")))',
    ])
    expect(ed.state.selection!.ranges).toEqual([range([1, 0, 0], 0), range([3, 0, 0], 0)])
  })

  it("is one undo step", () => {
    const ed = setup(doc(p("a")), caret([0, 0], 1))
    expectUndo(ed, () => ed.commands.insertToggle())
  })
})

describe('unwrapToggle', () => {
  it('turns the summary into a paragraph followed by the body blocks', () => {
    const ed = setup(doc(tg('S', [p('a'), p('b')]), p('z')), caret([0, 1, 1, 0], 1))
    expect(ed.can().unwrapToggle()).toBe(true)
    expect(ed.commands.unwrapToggle()).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("S")', 'paragraph("a")', 'paragraph("b")', 'paragraph("z")'])
    expect(ed.state.selection).toEqual(caret([2, 0], 1))
  })

  it('drops a body holding only an empty paragraph', () => {
    const ed = setup(doc(tg('S')), caret([0, 0, 0], 1))
    expect(ed.commands.unwrapToggle()).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("S")'])
    expect(ed.state.selection).toEqual(caret([0, 0], 1))
  })

  it('unwraps only the innermost toggle', () => {
    const ed = setup(doc(tg('S', [tg('in', [p('x')])])), caret([0, 1, 0, 0, 0], 0))
    expect(ed.commands.unwrapToggle()).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph("in"), paragraph("x")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('is false outside a toggle', () => {
    const ed = setup(doc(p('a')))
    expect(ed.can().unwrapToggle()).toBe(false)
    expect(ed.commands.unwrapToggle()).toBe(false)
  })

  it('is one undo step', () => {
    const ed = setup(doc(tg('S', [p('a')])), caret([0, 0, 0], 1))
    expectUndo(ed, () => ed.commands.unwrapToggle())
  })
})

describe('setToggleOpen / toggleOpen', () => {
  it('closes the toggle holding the caret; a caret in the summary stays', () => {
    const ed = setup(doc(tg('S', [p('a')])), caret([0, 0, 0], 1))
    expect(ed.commands.setToggleOpen(false)).toBe(true)
    expect(shape(ed)).toEqual(['toggle[closed](toggleSummary("S"), toggleBody(paragraph("a")))'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 1))
    expect(ed.can().setToggleOpen(false)).toBe(false)
    expect(ed.commands.setToggleOpen(true)).toBe(true)
    expect(ed.state.doc.children[0]!.data).toEqual({ open: true })
  })

  it('moves a caret inside the body to the summary end when closing', () => {
    const ed = setup(doc(tg('Sum', [p('a')])), caret([0, 1, 0, 0], 1))
    expect(ed.commands.toggleOpen()).toBe(true)
    expect(ed.state.doc.children[0]!.data).toEqual({ open: false })
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 3))
  })

  it('acts on the toggle at a path, leaving the selection elsewhere alone', () => {
    const ed = setup(doc(p('x'), tg('S', [p('a')])), caret([0, 0], 1))
    expect(ed.commands.toggleOpen([1])).toBe(true)
    expect(ed.state.doc.children[1]!.data).toEqual({ open: false })
    expect(ed.state.selection).toEqual(caret([0, 0], 1))
    expect(ed.commands.toggleOpen([0])).toBe(false)
  })

  it('acts on the innermost toggle of every range', () => {
    const ed = setup(doc(tg('A', [tg('in', [p('a')])]), tg('B')), carets(range([0, 1, 0, 0, 0], 0), range([1, 0, 0], 0)))
    expect(ed.commands.setToggleOpen(false)).toBe(true)
    expect(shape(ed)).toEqual([
      'toggle(toggleSummary("A"), toggleBody(toggle[closed](toggleSummary("in"), toggleBody(paragraph("a")))))',
      'toggle[closed](toggleSummary("B"), toggleBody(paragraph("")))',
    ])
  })

  it('is false outside a toggle', () => {
    const ed = setup(doc(p('a')))
    expect(ed.commands.toggleOpen()).toBe(false)
  })

  it('one undo restores the open state and the caret in the body', () => {
    const ed = setup(doc(tg('S', [p('a')])), caret([0, 1, 0, 0], 1))
    expectUndo(ed, () => ed.commands.setToggleOpen(false))
  })
})

describe('Enter', () => {
  it('at the summary end moves the caret into an empty first body paragraph', () => {
    const ed = setup(doc(tg('S')), caret([0, 0, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph("")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('at the summary end inserts a paragraph at the body start when the first block has content', () => {
    const ed = setup(doc(tg('S', [p('a')])), caret([0, 0, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph(""), paragraph("a")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('opens a closed toggle', () => {
    const ed = setup(doc(tg('S', [p('')], false)), caret([0, 0, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph("")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('in an empty summary of an empty toggle unwraps it', () => {
    const ed = setup(doc(p('a'), tg('')), caret([1, 0, 0], 0))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("a")', 'paragraph("")'])
    expect(ed.state.selection).toEqual(caret([1, 0], 0))
  })

  it('in an empty summary of a toggle with content goes to the body', () => {
    const ed = setup(doc(tg('', [p('a')])), caret([0, 0, 0], 0))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary(""), toggleBody(paragraph(""), paragraph("a")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('in the middle of the summary moves the rest into a new paragraph at the body start', () => {
    const ed = setup(doc(tg(txt('abcd', 'bold'), [p('x')], false)), caret([0, 0, 0], 2))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("ab"*), toggleBody(paragraph("cd"*), paragraph("x")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('at the start of a non-empty summary inserts a paragraph before the toggle', () => {
    const ed = setup(doc(tg('S')), caret([0, 0, 0], 0))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("")', 'toggle(toggleSummary("S"), toggleBody(paragraph("")))'])
    expect(ed.state.selection).toEqual(caret([1, 0, 0], 0))
  })

  it('deletes a selection inside the summary first', () => {
    const ed = setup(doc(tg('abcd')), sel([0, 0, 0], 1, [0, 0, 0], 3))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("a"), toggleBody(paragraph("d"), paragraph("")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('leaves Enter outside a toggle to the editor', () => {
    const ed = setup(doc(p('ab')), caret([0, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(false)
  })

  it('in the body is the editor split', () => {
    const ed = setup(doc(tg('S', [p('ab')])), caret([0, 1, 0, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(false)
  })

  it('works per range: summary carets get the toggle rules, the others the editor split', () => {
    const ed = setup(doc(tg('S'), p('ab')), carets(range([0, 0, 0], 1), range([1, 0], 1)))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph("")))', 'paragraph("a")', 'paragraph("b")'])
    expect(ed.state.selection!.ranges).toEqual([range([0, 1, 0, 0], 0), range([2, 0], 0)])
  })

  it('the insertParagraph intent behaves the same', () => {
    const ed = setup(doc(tg('S', [p('a')])), caret([0, 0, 0], 1))
    expect(ed.handleIntent({ inputType: 'insertParagraph', data: null, range: null })).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph(""), paragraph("a")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it("Shift-Enter in a summary behaves the same", () => {
    const ed = setup(doc(tg("S")), caret([0, 0, 0], 1))
    expect(ed.runKeymap("Shift-Enter")).toBe(true)
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('a summary split is one undo step', () => {
    const ed = setup(doc(tg('abcd')), caret([0, 0, 0], 2))
    expectUndo(ed, () => ed.runKeymap('Enter'))
  })
})

describe('Backspace', () => {
  it('at the start of an empty summary unwraps the toggle into paragraphs', () => {
    const ed = setup(doc(tg('', [p('a'), p('b')])), caret([0, 0, 0], 0))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("")', 'paragraph("a")', 'paragraph("b")'])
    expect(ed.state.selection).toEqual(caret([0, 0], 0))
  })

  it('at the start of a summary with text unwraps it too', () => {
    const ed = setup(doc(p('x'), tg('S')), caret([1, 0, 0], 0))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("x")', 'paragraph("S")'])
    expect(ed.state.selection).toEqual(caret([1, 0], 0))
  })

  it("at the start of the body's first paragraph moves the caret to the summary end", () => {
    const ed = setup(doc(tg('Sum', [p('a')])), caret([0, 1, 0, 0], 0))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("Sum"), toggleBody(paragraph("a")))'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 3))
  })

  it('at the start of a later body paragraph is the editor join', () => {
    const ed = setup(doc(tg('S', [p('a'), p('b')])), caret([0, 1, 1, 0], 0))
    expect(ed.runKeymap('Backspace')).toBe(false)
  })

  it('after a closed toggle removes an empty paragraph and goes to the summary end', () => {
    const ed = setup(doc(tg('S', [p('hidden')], false), p('')), caret([1, 0], 0))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed)).toEqual(['toggle[closed](toggleSummary("S"), toggleBody(paragraph("hidden")))'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 1))
  })

  it('after a closed toggle only moves the caret from a paragraph with text', () => {
    const ed = setup(doc(tg('S', [p('hidden')], false), p('x')), caret([1, 0], 0))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed)).toEqual(['toggle[closed](toggleSummary("S"), toggleBody(paragraph("hidden")))', 'paragraph("x")'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 1))
  })

  it('after an open toggle is the editor join', () => {
    const ed = setup(doc(tg('S', [p('a')]), p('x')), caret([1, 0], 0))
    expect(ed.runKeymap('Backspace')).toBe(false)
  })

  it('elsewhere is the editor delete', () => {
    const ed = setup(doc(tg('Sum')), caret([0, 0, 0], 2))
    expect(ed.runKeymap('Backspace')).toBe(false)
  })

  it('works per range', () => {
    const ed = setup(doc(tg('S', [p('a')]), p('xy')), carets(range([0, 1, 0, 0], 0), range([1, 0], 2)))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph("a")))', 'paragraph("x")'])
    expect(ed.state.selection!.ranges).toEqual([range([0, 0, 0], 1), range([1, 0], 1)])
  })

  it("in a nested toggle unwraps only that one", () => {
    const ed = setup(doc(tg("S", [p("a"), tg("in", [p("x")])])), caret([0, 1, 1, 0, 0], 0))
    expect(ed.runKeymap("Backspace")).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("S"), toggleBody(paragraph("a"), paragraph("in"), paragraph("x")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 1, 0], 0))
  })

  it("the deleteContentBackward intent behaves the same", () => {
    const ed = setup(doc(tg("", [p("a")])), caret([0, 0, 0], 0))
    expect(ed.handleIntent({ inputType: "deleteContentBackward", data: null, range: null })).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("")', 'paragraph("a")'])
  })

  it('an unwrap is one undo step', () => {
    const ed = setup(doc(tg('', [p('a')])), caret([0, 0, 0], 0))
    expectUndo(ed, () => ed.runKeymap('Backspace'))
  })
})

describe('Delete', () => {
  it('at the end of a closed summary does nothing (no join with hidden content)', () => {
    const ed = setup(doc(tg('S', [p('hidden')], false)), caret([0, 0, 0], 1))
    const before = ed.state
    expect(ed.runKeymap('Delete')).toBe(true)
    expect(ed.state.doc).toBe(before.doc)
  })

  it('at the end of an open summary is the editor delete', () => {
    const ed = setup(doc(tg('S', [p('a')])), caret([0, 0, 0], 1))
    expect(ed.runKeymap('Delete')).toBe(false)
  })

  it('before a closed toggle removes an empty paragraph and goes to the summary start', () => {
    const ed = setup(doc(p(''), tg('S', [p('hidden')], false)), caret([0, 0], 0))
    expect(ed.runKeymap('Delete')).toBe(true)
    expect(shape(ed)).toEqual(['toggle[closed](toggleSummary("S"), toggleBody(paragraph("hidden")))'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 0))
  })

  it('before a closed toggle only moves the caret from a paragraph with text (the summary stays)', () => {
    const ed = setup(doc(p('x'), tg('S', [p('hidden')], false)), caret([0, 0], 1))
    expect(ed.runKeymap('Delete')).toBe(true)
    expect(shape(ed)).toEqual(['paragraph("x")', 'toggle[closed](toggleSummary("S"), toggleBody(paragraph("hidden")))'])
    expect(ed.state.selection).toEqual(caret([1, 0, 0], 0))
  })

  it('before an open toggle is the editor delete', () => {
    const ed = setup(doc(p('x'), tg('S')), caret([0, 0], 1))
    expect(ed.runKeymap('Delete')).toBe(false)
  })

  it('the deleteContentForward intent behaves the same', () => {
    const ed = setup(doc(tg('S', [p('hidden')], false)), caret([0, 0, 0], 1))
    const before = ed.state
    expect(ed.handleIntent({ inputType: 'deleteContentForward', data: null, range: null })).toBe(true)
    expect(ed.state.doc).toBe(before.doc)
    const ed2 = setup(doc(p('x'), tg('S', [p('hidden')], false)), caret([0, 0], 1))
    expect(ed2.handleIntent({ inputType: 'deleteContentForward', data: null, range: null })).toBe(true)
    expect(shape(ed2)[0]).toBe('paragraph("x")')
    expect(ed2.state.selection).toEqual(caret([1, 0, 0], 0))
  })
})

describe('native <details> without node views', () => {
  it('a click on a summary does not toggle the DOM behind the model', () => {
    const ed = setup(doc(tg('S', [p('a')], false)), caret([0, 0, 0], 0))
    const root = document.createElement('div')
    document.body.append(root)
    ed.mount(root)
    const details = root.querySelector('details')!
    const summary = details.querySelector('summary')!
    expect(details.open).toBe(false)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    summary.dispatchEvent(click)
    // happy-dom flips `open` even for a prevented click; browsers do not (e2e "native <details>").
    expect(click.defaultPrevented).toBe(true)
    // The commands are the way to open it: the DOM follows the model.
    ed.commands.toggleOpen([0])
    expect(root.querySelector('details')!.open).toBe(true)
    ed.destroy()
  })

  it('a click elsewhere is left alone', () => {
    const ed = setup(doc(p('x')), caret([0, 0], 0))
    const root = document.createElement('div')
    document.body.append(root)
    ed.mount(root)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    root.querySelector('p')!.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    ed.destroy()
  })
})

describe('input rule', () => {
  it('">> " at the start of a paragraph makes a toggle; one undo restores the typed text', () => {
    const ed = setup(doc(p('')), caret([0, 0], 0))
    type(ed, '>> ')
    expect(shape(ed)).toEqual(['toggle(toggleSummary(""), toggleBody(paragraph("")))'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 0))
    type(ed, 'Title')
    expect(shape(ed)[0]).toBe('toggle(toggleSummary("Title"), toggleBody(paragraph("")))')
    ed.commands.undo()
    ed.commands.undo()
    expect(shape(ed)).toEqual(['paragraph(">> ")'])
  })

  it('keeps the text after the caret as the summary', () => {
    const ed = setup(doc(p('abc')), caret([0, 0], 0))
    type(ed, '>> ')
    expect(shape(ed)).toEqual(['toggle(toggleSummary("abc"), toggleBody(paragraph("")))'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 0))
  })

  it('does not fire in a summary', () => {
    const ed = setup(doc(tg('')), caret([0, 0, 0], 0))
    type(ed, '>> ')
    expect(shape(ed)).toEqual(['toggle(toggleSummary(">> "), toggleBody(paragraph("")))'])
  })
})

/** Pastes clipboard flavors (MIME type to value) at the selection through the paste intent. */
function paste(ed: Ed, data: Record<string, string>) {
  const dataTransfer = { getData: (t: string) => data[t] ?? '' } as unknown as DataTransfer
  return ed.handleIntent({ inputType: 'insertFromPaste', data: null, range: mainRange(ed.state.selection!), dataTransfer })
}

describe('<details> without a leading <summary> (setContent and paste)', () => {
  const setupRich = () =>
    createTestEditor({ plugins: [paragraph, bold, codeBlock, blockquote, ...lists, ...togglePlugins], doc: doc(p('')), selection: caret([0, 0], 0) })
  /** The doc's blocks after `setContent(html)`, and after pasting `html` into an empty paragraph (the same). */
  const both = (html: string) => {
    const a = setupRich()
    a.setContent(html)
    const b = setupRich()
    paste(b as unknown as Ed, { 'text/html': html })
    const set = shape(a as unknown as Ed)
    expect(shape(b as unknown as Ed)).toEqual(set)
    return set
  }

  it('no summary: an empty summary, every block in the body', () => {
    expect(both('<details><p>a</p><p>b</p></details>')).toEqual([
      'toggle[closed](toggleSummary(""), toggleBody(paragraph("a"), paragraph("b")))',
    ])
  })

  it('no summary, loose text: the text goes in the body', () => {
    expect(both('<details open>loose</details>')).toEqual(['toggle(toggleSummary(""), toggleBody(paragraph("loose")))'])
  })

  it('no summary, a list first: the list stays whole in the body', () => {
    expect(both('<details open><ul><li>a</li><li>b</li></ul><p>c</p></details>')).toEqual([
      'toggle(toggleSummary(""), toggleBody(bulletList(listItem(paragraph("a")), listItem(paragraph("b"))), paragraph("c")))',
    ])
  })

  it('no summary, a quote first: the quote stays whole in the body', () => {
    expect(both('<details open><blockquote><p>q</p></blockquote></details>')).toEqual([
      'toggle(toggleSummary(""), toggleBody(blockquote(paragraph("q"))))',
    ])
  })

  it('a summary after a block: it is the summary, the block goes in the body', () => {
    expect(both('<details open><p>a</p><summary>s</summary><p>b</p></details>')).toEqual([
      'toggle(toggleSummary("s"), toggleBody(paragraph("a"), paragraph("b")))',
    ])
  })

  it('two summaries: the first is the summary, the second a nested (open) toggle; the blocks after it stay in the body', () => {
    expect(both('<details open><summary>s</summary><p>a</p><summary>t</summary><p>b</p></details>')).toEqual([
      'toggle(toggleSummary("s"), toggleBody(paragraph("a"), toggle(toggleSummary("t"), toggleBody(paragraph(""))), paragraph("b")))',
    ])
  })
})

describe('paste', () => {
  it('pastes <details> HTML from another app as a toggle', () => {
    const ed = setup(doc(p('')), caret([0, 0], 0))
    paste(ed, { 'text/html': '<details open><summary>Pasted</summary><p>one</p><p>two</p></details>' })
    expect(view(ed.getJSON() as Doc)).toContain('toggle(toggleSummary("Pasted"), toggleBody(paragraph("one"), paragraph("two")))')
  })

  it('HTML blocks pasted in a summary: the first line joins the summary, the others open the body', () => {
    const ed = setup(doc(tg('abcd', [p('x')], false)), caret([0, 0, 0], 2))
    expect(paste(ed, { 'text/html': '<p>1</p><p>2</p><p>3</p>', 'text/plain': '1\n2\n3' })).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("ab1"), toggleBody(paragraph("2"), paragraph("3cd"), paragraph("x")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 1, 0], 1))
    // One undo step.
    ed.commands.undo()
    expect(shape(ed)).toEqual(['toggle[closed](toggleSummary("abcd"), toggleBody(paragraph("x")))'])
    expect(ed.state.selection).toEqual(caret([0, 0, 0], 2))
  })

  it('plain-text lines pasted at the summary end', () => {
    const ed = setup(doc(tg('S')), caret([0, 0, 0], 1))
    expect(paste(ed, { 'text/plain': 'one\ntwo' })).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("Sone"), toggleBody(paragraph("two")))'])
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 3))
  })

  it('a single block pasted in a summary joins it', () => {
    const ed = setup(doc(tg('S')), caret([0, 0, 0], 1))
    expect(paste(ed, { 'text/html': '<p>more</p>' })).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("Smore"), toggleBody(paragraph("")))'])
  })

  it('a selection in the summary is replaced', () => {
    const ed = setup(doc(tg('abcd')), sel([0, 0, 0], 1, [0, 0, 0], 3))
    expect(paste(ed, { 'text/plain': 'X\nY' })).toBe(true)
    expect(shape(ed)).toEqual(['toggle(toggleSummary("aX"), toggleBody(paragraph("Yd"), paragraph("")))'])
  })
})
