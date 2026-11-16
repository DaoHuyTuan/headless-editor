// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import type { ElementNode, Node } from '@penline/core'
import { createTestEditor, doc, el, sel, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { blockquote } from '@penline/blockquote'
import { lists } from '@penline/list'
import { tablePlugins } from '@penline/table'
import { togglePlugins } from '@penline/toggle'
import { divider } from '../src/index'

const p = (s = '') => el('paragraph', txt(s))
const plugins = [paragraph, blockquote, ...lists, ...tablePlugins, ...togglePlugins, divider] as const

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

/** A compact picture of a node: `type(children)`, texts quoted. */
function show(n: Node): string {
  if ('text' in n) return JSON.stringify(n.text)
  return `${n.type}(${(n.children ?? []).map(show).join(', ')})`
}

function setup(node: ElementNode, at: number[]) {
  const ed = createTestEditor({ plugins, doc: doc(node), selection: sel(at, 0) })
  return {
    ed,
    shape: () => show(ed.getJSON() as unknown as Node),
    type: (s: string) => {
      for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
    },
  }
}

const item = (...blocks: Node[]): ElementNode => el('bulletList', el('listItem', ...blocks))
const quote = (...blocks: Node[]): ElementNode => el('blockquote', ...blocks)
const cell = (...blocks: Node[]): ElementNode => el('table', el('tableRow', el('tableCell', ...blocks), el('tableCell', p('b'))))
const toggle = (...body: Node[]): ElementNode => el('toggle', { open: true }, el('toggleSummary', txt('s')), el('toggleBody', ...body))

describe('insertDivider in containers (a caret at the start of a block puts it before the block)', () => {
  it('list item: the first paragraph stays first, so the divider goes in front of the list', () => {
    const t = setup(item(p('a'), p('b')), [0, 0, 0, 0])
    expect(t.ed.commands.insertDivider()).toBe(true)
    expect(t.shape()).toBe('doc(divider(), bulletList(listItem(paragraph("a"), paragraph("b"))))')
  })

  it('list item: after a later paragraph it goes inside the item', () => {
    const t = setup(item(p('a'), p('')), [0, 0, 1, 0])
    expect(t.ed.commands.insertDivider()).toBe(true)
    expect(t.shape()).toBe('doc(bulletList(listItem(paragraph("a"), divider(), paragraph(""))))')
  })

  it('list item: an empty first paragraph is kept (the item must start with one)', () => {
    const t = setup(item(p('')), [0, 0, 0, 0])
    expect(t.ed.commands.insertDivider()).toBe(true)
    expect(t.shape()).toBe('doc(bulletList(listItem(paragraph(""), divider(), paragraph(""))))')
  })

  it('blockquote', () => {
    const t = setup(quote(p('a'), p('b')), [0, 0, 0])
    expect(t.ed.commands.insertDivider()).toBe(true)
    expect(t.shape()).toBe('doc(blockquote(divider(), paragraph("a"), paragraph("b")))')
    expect(t.ed.state.selection!.ranges[0]!.anchor).toEqual({ path: [0, 1, 0], offset: 0 })
  })

  it('table cell', () => {
    const t = setup(cell(p('a')), [0, 0, 0, 0, 0])
    expect(t.ed.commands.insertDivider()).toBe(true)
    expect(t.shape()).toBe('doc(table(tableRow(tableCell(divider(), paragraph("a")), tableCell(paragraph("b")))))')
  })

  it('toggle body', () => {
    const t = setup(toggle(p('a')), [0, 1, 0, 0])
    expect(t.ed.commands.insertDivider()).toBe(true)
    expect(t.shape()).toBe('doc(toggle(toggleSummary("s"), toggleBody(divider(), paragraph("a"))))')
  })

  it('toggle summary: the divider goes before the toggle (a summary holds inline content only)', () => {
    const t = setup(toggle(p('a')), [0, 0, 0])
    expect(t.ed.commands.insertDivider()).toBe(true)
    expect(t.shape()).toBe('doc(divider(), toggle(toggleSummary("s"), toggleBody(paragraph("a"))))')
  })
})

describe('the --- input rule in containers', () => {
  it('list item, first empty paragraph: a no-op, the text stays as typed', () => {
    const t = setup(item(p('')), [0, 0, 0, 0])
    t.type('---')
    expect(t.shape()).toBe('doc(bulletList(listItem(paragraph("---"))))')
  })

  it('list item, a later empty paragraph: replaced', () => {
    const t = setup(item(p('a'), p('')), [0, 0, 1, 0])
    t.type('---')
    expect(t.shape()).toBe('doc(bulletList(listItem(paragraph("a"), divider(), paragraph(""))))')
  })

  it('blockquote: replaces the paragraph', () => {
    const t = setup(quote(p('')), [0, 0, 0])
    t.type('---')
    expect(t.shape()).toBe('doc(blockquote(divider(), paragraph("")))')
  })

  it('table cell: replaces the paragraph', () => {
    const t = setup(cell(p('')), [0, 0, 0, 0, 0])
    t.type('---')
    // The cell is valid with the divider alone (block+), so the core adds no paragraph after it and the
    // caret leaves the cell.
    expect(t.shape()).toBe('doc(table(tableRow(tableCell(divider()), tableCell(paragraph("b")))))')
    expect(t.ed.state.selection!.ranges[0]!.anchor.path).toEqual([0, 0, 1, 0, 0])
  })

  it('toggle body: replaces the paragraph', () => {
    const t = setup(toggle(p('')), [0, 1, 0, 0])
    t.type('---')
    expect(t.shape()).toBe('doc(toggle(toggleSummary("s"), toggleBody(divider(), paragraph(""))))')
  })

  it('toggle summary: not a paragraph, the text stays', () => {
    const t = setup(el('toggle', { open: true }, el('toggleSummary', txt('')), el('toggleBody', p('a'))), [0, 0, 0])
    t.type('---')
    expect(t.shape()).toBe('doc(toggle(toggleSummary("---"), toggleBody(paragraph("a"))))')
  })
})
