// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { el, txt } from '@penline/core/testing'
import { caret, docOf, li, ol, p, setup, shape, ti, tl, ul } from './helpers'

describe('lists directly inside lists (Google Docs markup)', () => {
  const GDOCS = '<ul><li><p>one</p></li><ul><li><p>two</p></li></ul><li><p>three</p></li></ul>'

  it('a pasted nested list goes into the end of the item before it', () => {
    const { ed, paste } = setup(docOf(p()), caret([0, 0]))
    expect(paste({ 'text/html': GDOCS, 'text/plain': 'one\ntwo\nthree' })).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('one'), ul(li(p('two')))), li(p('three'))))))
  })

  it('the <ol> variant, two levels deep', () => {
    const { ed, paste } = setup(docOf(p()), caret([0, 0]))
    paste({ 'text/html': '<ol><li>one</li><ol><li>two</li><ol><li>deep</li></ol></ol><li>three</li></ol>' })
    expect(shape(ed.state.doc as never)).toEqual(
      shape(docOf(ol(1, li(p('one'), ol(1, li(p('two'), ol(1, li(p('deep')))))), li(p('three'))))),
    )
  })

  it('setContent repairs it too', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent(GDOCS)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('one'), ul(li(p('two')))), li(p('three'))))))
  })

  it('a nested list with no item before it gets an item of its own', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent('<ul><ul><li>two</li></ul><li>three</li></ul>')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p(), ul(li(p('two')))), li(p('three'))))))
  })
})

describe('joining only what an edit made adjacent', () => {
  it('typing in a loaded doc does not merge lists that were already adjacent', () => {
    const { ed, type } = setup(docOf(ol(1, li(p('a')), li(p('b'))), ol(1, li(p('c')))), caret([1, 0, 0, 0], 1))
    type('x')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ol(1, li(p('a')), li(p('b'))), ol(1, li(p('cx'))))))
  })

  it('setContent of a large flat doc stays fast', () => {
    const { ed } = setup(docOf(p()))
    const html = Array.from({ length: 5000 }, (_, i) => `<p>line ${i}</p>`).join('')
    ed.setContent(html)
    // Replacing a large doc with another one: every old and new child differs.
    const t0 = performance.now()
    ed.setContent(html)
    // Generous: about 0.15 s without the list plugins; an O(n²) scan took seconds.
    expect(performance.now() - t0).toBeLessThan(1500)
    expect(ed.state.doc.children).toHaveLength(5000)
  })
})

describe('Mod-Enter toggles a task item', () => {
  it('checks and unchecks the task item at the caret', () => {
    const { ed } = setup(docOf(tl(ti(false, p('a')))), caret([0, 0, 0, 0], 1))
    expect(ed.runKeymap('Mod-Enter')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(true, p('a'))))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0, 0], 1))
    expect(ed.runKeymap('Mod-Enter')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a'))))))
  })

  it('is not consumed outside a task item', () => {
    const { ed } = setup(docOf(ul(li(p('a')))), caret([0, 0, 0, 0]))
    expect(ed.runKeymap('Mod-Enter')).toBe(false)
  })
})

describe('toggleTaskChecked never crosses a plain list item', () => {
  it('a caret in a bullet list nested in a task item does not toggle the outer task', () => {
    const { ed } = setup(docOf(tl(ti(false, p('a'), ul(li(p('b')))))), caret([0, 0, 1, 0, 0, 0]))
    expect(ed.commands.toggleTaskChecked()).toBe(false)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a'), ul(li(p('b'))))))))
  })
})

describe('Enter in an empty item with a sublist', () => {
  it('lifts the item instead of adding an empty one', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p(), ul(li(p('c')))))), caret([0, 1, 0, 0]))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p(), ul(li(p('c'))))))
  })

  it('nested: outdents it with its sublist', () => {
    const start = docOf(ul(li(p('a'), ul(li(p(), ul(li(p('c'))))))))
    const { ed } = setup(start, caret([0, 0, 1, 0, 0, 0]))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p(), ul(li(p('c'))))))))
  })
})

void el
void txt
