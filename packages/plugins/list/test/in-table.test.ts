// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { Doc, ElementNode, Node } from '@penline/core'
import { createTestEditor, el, sel, stripIds } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { tablePlugins } from '@penline/table'
import { lists } from '../src/index'
import { li, p, ti, tl, ul } from './helpers'

const cell = (...blocks: Node[]): ElementNode => el('tableCell', ...blocks)
const table = (...cells: ElementNode[]): ElementNode => el('table', el('tableRow', ...cells))
const docOf = (...blocks: ElementNode[]): Doc => ({ type: 'doc', children: blocks })

// Both orders: the plugins' priorities decide, not the order they are installed in.
describe.each([
  ['table first', [paragraph, ...tablePlugins, ...lists]],
  ['lists first', [paragraph, ...lists, ...tablePlugins]],
])('a list inside a table cell (%s)', (_name, plugins) => {
  const setup = (content: Doc, path: number[], offset: number) =>
    createTestEditor({ plugins: plugins as never, doc: content, selection: sel(path, offset) })

  it('Tab in a list item indents it instead of moving to the next cell', () => {
    const ed = setup(docOf(table(cell(ul(li(p('a')), li(p('b')))), cell(p('c')))), [0, 0, 0, 0, 1, 0, 0], 1)
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(stripIds(ed.state.doc)).toEqual(stripIds(docOf(table(cell(ul(li(p('a'), ul(li(p('b')))))), cell(p('c'))))))
    expect(ed.state.selection).toEqual(sel([0, 0, 0, 0, 0, 1, 0, 0, 0], 1))
  })

  it('Tab in a task item indents it too', () => {
    const ed = setup(docOf(table(cell(tl(ti(false, p('a')), ti(true, p('b')))), cell(p('c')))), [0, 0, 0, 0, 1, 0, 0], 1)
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(stripIds(ed.state.doc)).toEqual(stripIds(docOf(table(cell(tl(ti(false, p('a'), tl(ti(true, p('b')))))), cell(p('c'))))))
  })

  it('Tab in a first item (nothing to sink) falls through to the table: the next cell is selected', () => {
    const ed = setup(docOf(table(cell(ul(li(p('a')), li(p('b')))), cell(p('c')))), [0, 0, 0, 0, 0, 0, 0], 1)
    const before = ed.state.doc
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.doc).toBe(before)
    expect(ed.state.selection).toEqual({ ranges: [{ anchor: { path: [0, 0, 1, 0, 0], offset: 0 }, focus: { path: [0, 0, 1, 0, 0], offset: 1 } }], main: 0 })
  })

  it('Shift-Tab in a nested item lifts it', () => {
    const ed = setup(docOf(table(cell(ul(li(p('a'), ul(li(p('b')))))), cell(p('c')))), [0, 0, 0, 0, 0, 1, 0, 0, 0], 1)
    expect(ed.runKeymap('Shift-Tab')).toBe(true)
    expect(stripIds(ed.state.doc)).toEqual(stripIds(docOf(table(cell(ul(li(p('a')), li(p('b')))), cell(p('c'))))))
  })

  it('Tab in a paragraph of the cell still moves to the next cell', () => {
    const ed = setup(docOf(table(cell(p('x'), ul(li(p('a')))), cell(p('c')))), [0, 0, 0, 0, 0], 1)
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.selection).toEqual({ ranges: [{ anchor: { path: [0, 0, 1, 0, 0], offset: 0 }, focus: { path: [0, 0, 1, 0, 0], offset: 1 } }], main: 0 })
  })
})

