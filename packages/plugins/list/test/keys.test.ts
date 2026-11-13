// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { caret, code, docOf, li, ol, p, setup, shape, ti, tl, ul } from './helpers'

describe('keys', () => {
  it('Enter splits an item; Enter in the new empty item lifts it out', () => {
    const { ed } = setup(docOf(ul(li(p('a')))), caret([0, 0, 0, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p())))))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p())))
  })

  it('Enter outside a list is the core split', () => {
    const { ed } = setup(docOf(p('ab')), caret([0, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(false)
  })

  it('Enter in a code block inside an item stays the code block newline', () => {
    const { ed } = setup(docOf(ul(li(p('a'), code('x')))), caret([0, 0, 1, 0], 1))
    expect(ed.runKeymap('Enter')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), code('x\n'))))))
  })

  it('the insertParagraph intent splits an item too', () => {
    const { ed, intent } = setup(docOf(ul(li(p('ab')))), caret([0, 0, 0, 0], 1))
    expect(intent('insertParagraph')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
  })

  it('Tab sinks, Shift-Tab lifts', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')))), caret([0, 1, 0, 0]))
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b'))))))))
    expect(ed.runKeymap('Shift-Tab')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
  })

  it('Tab on the first item changes nothing but is consumed', () => {
    const { ed } = setup(docOf(ul(li(p('a')))), caret([0, 0, 0, 0]))
    const before = ed.state
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.doc).toBe(before.doc)
  })

  it('Tab outside a list is not consumed', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    expect(ed.runKeymap('Tab')).toBe(false)
    expect(ed.runKeymap('Shift-Tab')).toBe(false)
  })

  it('Backspace at the start of a nested item outdents it', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')))))), caret([0, 0, 1, 0, 0, 0]))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0]))
  })

  it('Backspace at the start of a top-level item unwraps it into a paragraph', () => {
    const { ed } = setup(docOf(p('x'), ul(li(p('a')), li(p('b')))), caret([1, 1, 0, 0]))
    expect(ed.runKeymap('Backspace')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(p('x'), ul(li(p('a'))), p('b'))))
  })

  it('Backspace elsewhere in an item is the core delete', () => {
    const { ed } = setup(docOf(ul(li(p('ab')))), caret([0, 0, 0, 0], 1))
    expect(ed.runKeymap('Backspace')).toBe(false)
  })

  it('the deleteContentBackward intent at an item start lifts too', () => {
    const { ed, intent } = setup(docOf(ul(li(p('a')))), caret([0, 0, 0, 0]))
    expect(intent('deleteContentBackward')).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(p('a'))))
  })

  it('Mod-Shift-8 / 7 / 9 toggle the list types', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    expect(ed.runKeymap('Mod-Shift-8')).toBe(true)
    expect(ed.state.doc.children[0]!.type).toBe('bulletList')
    expect(ed.runKeymap('Mod-Shift-7')).toBe(true)
    expect(ed.state.doc.children[0]!.type).toBe('orderedList')
    expect(ed.runKeymap('Mod-Shift-9')).toBe(true)
    expect(ed.state.doc.children[0]!.type).toBe('taskList')
  })

  it('one undo reverts an Enter split', () => {
    const { ed } = setup(docOf(tl(ti(false, p('ab')))), caret([0, 0, 0, 0], 1))
    const before = ed.state
    ed.runKeymap('Enter')
    ed.commands.undo()
    expect(shape(ed.state.doc as never)).toEqual(shape(before.doc as never))
    expect(ed.state.selection).toEqual(before.selection)
  })
})

describe('input rules', () => {
  it.each([
    ['- ', 'bulletList'],
    ['* ', 'bulletList'],
    ['1. ', 'orderedList'],
    ['[ ] ', 'taskList'],
  ])('%j at a paragraph start makes a %s', (marker, type) => {
    const { ed, type: typeText } = setup(docOf(p()), caret([0, 0]))
    typeText(marker + 'x')
    expect(ed.state.doc.children[0]!.type).toBe(type)
    expect(shape(ed.state.doc.children[0]!.children![0] as never)).toEqual(
      shape((type === 'taskList' ? ti(false, p('x')) : li(p('x'))) as never),
    )
  })

  it('"3. " starts the ordered list at 3', () => {
    const { ed, type } = setup(docOf(p()), caret([0, 0]))
    type('3. ')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ol(3, li(p())))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0, 0]))
  })

  it('"[x] " makes a checked task item', () => {
    const { ed, type } = setup(docOf(p()), caret([0, 0]))
    type('[x] ')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(true, p())))))
  })

  it('one undo restores the typed marker', () => {
    const { ed, type } = setup(docOf(p()), caret([0, 0]))
    type('- ')
    ed.commands.undo()
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(p('- '))))
    expect(ed.state.selection).toEqual(caret([0, 0], 2))
  })

  it('does not fire in the middle of a paragraph', () => {
    const { ed, type } = setup(docOf(p('a')), caret([0, 0], 1))
    type('- ')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(p('a- '))))
  })

  it('does not fire at the start of a list item (its paragraph cannot be wrapped)', () => {
    const { ed, type } = setup(docOf(ul(li(p()))), caret([0, 0, 0, 0]))
    type('- ')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('- '))))))
  })

  it('joins a list typed right after one of the same type', () => {
    const { ed, type } = setup(docOf(ul(li(p('a'))), p()), caret([1, 0]))
    type('- b')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
  })
})

describe('paste', () => {
  it('pastes a nested list from outside HTML into an empty paragraph', () => {
    const { ed, paste } = setup(docOf(p()), caret([0, 0]))
    paste({ 'text/html': '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>' })
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b')))), li(p('c'))))))
  })
})
