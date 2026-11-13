// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mainRange, nodeSelection, toRange } from '@penline/core'
import { FRAGMENT_MIME, serializeForClipboard } from '@penline/core/internal'
import { el, sel } from '@penline/core/testing'
import { liftListItem, sinkListItem, splitListItem, toggleList } from '../src/index'
import { caret, carets, docOf, li, p, setup, shape, ul } from './helpers'

describe('explicit range and forEachRange semantics', () => {
  it('with an explicit range only that range is edited; the others are mapped', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')), li(p('c')))), carets([[0, 1, 0, 0], 0], [[0, 2, 0, 0], 1]))
    const tr = ed.createTransaction()
    const second = tr.selection!.ranges[1]!
    expect(sinkListItem(tr, second)).toBe(true)
    ed.dispatch(tr)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'), ul(li(p('c'))))))))
    expect(ed.state.selection).toEqual(carets([[0, 1, 0, 0], 0], [[0, 1, 1, 0, 0, 0], 1]))
  })

  it('inside a forEachRange callback a call without a range throws in dev mode', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')))), caret([0, 1, 0, 0]))
    const tr = ed.createTransaction()
    expect(() => tr.forEachRange(() => void sinkListItem(tr))).toThrow(/pass the callback range/)
  })

  it('inside a forEachRange callback acts at the given range and leaves the selection to the run', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')))), caret([0, 1, 0, 0], 1))
    const tr = ed.createTransaction()
    tr.forEachRange((range, t) => void sinkListItem(t, range))
    ed.dispatch(tr)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b'))))))))
    expect(ed.state.selection).toEqual(caret([0, 0, 1, 0, 0, 0], 1))
  })

  it('a node selection in a sunk item stays a node selection of the moved node', () => {
    const atom = el('mystery')
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b'), atom))))
    ed.dispatch(ed.createTransaction().setSelection(nodeSelection(ed.state.doc, ed.registry, [0, 1, 1])))
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b'), atom)))))))
    expect(mainRange(ed.state.selection!).node).toEqual([0, 0, 1, 0, 1])
  })

  it('two carets in one item sink it once', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('bc')))), carets([[0, 1, 0, 0], 0], [[0, 1, 0, 0], 2]))
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('bc'))))))))
  })

  it('two carets in one item lift it once', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('bc')))))), carets([[0, 0, 1, 0, 0, 0], 0], [[0, 0, 1, 0, 0, 0], 2]))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('bc'))))))
  })

  it('multi-range results match the single-range results at each range', () => {
    const one = (start: number) => {
      const { ed } = setup(docOf(ul(li(p('a')), li(p('b')))), caret([0, 1, 0, 0], start))
      ed.commands.sinkListItem()
      return shape(ed.state.doc as never)
    }
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b'))), p('x'), ul(li(p('a')), li(p('b')))), carets([[0, 1, 0, 0], 0], [[2, 1, 0, 0], 1]))
    ed.commands.sinkListItem()
    const doc = shape(ed.state.doc as never) as { children: unknown[] }
    expect({ type: 'doc', children: [doc.children[0]] }).toEqual(one(0))
    expect({ type: 'doc', children: [doc.children[2]] }).toEqual(one(1))
  })

  it('the transaction functions take no list action outside lists and change nothing', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    const tr = ed.createTransaction()
    expect(sinkListItem(tr)).toBe(false)
    expect(liftListItem(tr)).toBe(false)
    expect(splitListItem(tr)).toBe(false)
    expect(toggleList(tr, 'paragraph')).toBe(false)
    expect(tr.ops).toEqual([])
  })

  it('invalid list data sets rejected and changes nothing', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    expect(ed.commands.toggleOrderedList(-2)).toBe(false)
    expect(ed.state.doc.children[0]!.type).toBe('paragraph')
  })
})

describe('mixed ranges for the keys', () => {
  it('Enter splits the item at one range and the paragraph at the other', () => {
    const { ed } = setup(docOf(ul(li(p('ab'))), p('cd')), carets([[0, 0, 0, 0], 1], [[1, 0], 1]))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))), p('c'), p('d'))))
  })

  it('Backspace lifts at the item start and deletes a character at the other caret', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b'))), p('cd')), carets([[0, 1, 0, 0], 0], [[1, 0], 2]))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p('b'), p('c'))))
  })
})

describe('copy and paste inside the editor', () => {
  it('two copied items pasted into an item paragraph become two items of that list', () => {
    const { ed, paste } = setup(docOf(ul(li(p('a')), li(p('b'))), p('x'), ul(li(p('c')))), sel([0, 0, 0, 0], 0, [0, 1, 0, 0], 1))
    const { html, text, json } = serializeForClipboard(ed, toRange(mainRange(ed.state.selection!)))
    const tr = ed.createTransaction()
    tr.setSelection(caret([2, 0, 0, 0], 1))
    ed.dispatch(tr)
    paste({ [FRAGMENT_MIME]: json, 'text/html': html, 'text/plain': text })
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))), p('x'), ul(li(p('ca')), li(p('b'))))))
  })

  it('the clipboard HTML of two items is a list another app can read', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')))), sel([0, 0, 0, 0], 0, [0, 1, 0, 0], 1))
    const { html, text } = serializeForClipboard(ed, toRange(mainRange(ed.state.selection!)))
    expect(html).toContain('<ul><li><p>a</p></li><li><p>b</p></li></ul>')
    expect(text).toBe('a\nb')
  })
})
