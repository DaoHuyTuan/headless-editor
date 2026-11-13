// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { sel } from '@penline/core/testing'
import { caret, carets, code, docOf, li, ol, p, quote, setup, shape, ti, tl, ul } from './helpers'

describe('toggleBulletList / toggleOrderedList / toggleTaskList', () => {
  it('wraps a paragraph into a bullet list; the caret stays in its text', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0], 1))
    expect(ed.commands.toggleBulletList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0, 0], 1))
  })

  it('wraps each covered paragraph into its own item', () => {
    const { ed } = setup(docOf(p('a'), p('b'), p('c')), sel([0, 0], 0, [1, 0], 1))
    expect(ed.commands.toggleOrderedList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ol(1, li(p('a')), li(p('b'))), p('c'))))
    expect(ed.state.selection).toEqual(sel([0, 0, 0, 0], 0, [0, 1, 0, 0], 1))
  })

  it('toggleOrderedList(start) sets the start', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    expect(ed.commands.toggleOrderedList(5)).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ol(5, li(p('a'))))))
  })

  it('wraps into a task list with unchecked task items', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    expect(ed.commands.toggleTaskList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a'))))))
  })

  it('unwraps the items of a list of the same type into paragraphs', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')), li(p('c')))), caret([0, 1, 0, 0], 1))
    expect(ed.commands.toggleBulletList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p('b'), ul(li(p('c'))))))
    expect(ed.state.selection).toEqual(caret([1, 0], 1))
  })

  it('converts the nearest list to another type, items included', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')))), caret([0, 1, 0, 0], 1))
    expect(ed.commands.toggleOrderedList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ol(1, li(p('a')), li(p('b'))))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 1))
    expect(ed.commands.toggleTaskList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a')), ti(false, p('b'))))))
    expect(ed.commands.toggleBulletList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 1))
  })

  it('converts only the innermost list', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')))))), caret([0, 0, 1, 0, 0, 0]))
    expect(ed.commands.toggleOrderedList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ol(1, li(p('b'))))))))
  })

  it('refuses a block that cannot be an item alone (no ops)', () => {
    const { ed } = setup(docOf(code('x')), caret([0, 0]))
    const before = ed.state
    expect(ed.can().toggleBulletList()).toBe(false)
    expect(ed.commands.toggleBulletList()).toBe(false)
    expect(ed.state).toBe(before)
  })

  it('one undo restores the doc and the selection', () => {
    const { ed } = setup(docOf(p('a'), p('b')), sel([0, 0], 0, [1, 0], 1))
    const before = ed.state
    ed.commands.toggleBulletList()
    ed.commands.undo()
    expect(shape(ed.state.doc as never)).toEqual(shape(before.doc as never))
    expect(ed.state.selection).toEqual(before.selection)
  })

  it('a paragraph wrapped right after a list of the same type joins it', () => {
    const { ed } = setup(docOf(ul(li(p('a'))), p('b')), caret([1, 0]))
    expect(ed.commands.toggleBulletList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0]))
  })

  it('acts at every range', () => {
    const { ed } = setup(docOf(p('a'), p('x'), p('b')), carets([[0, 0], 0], [[2, 0], 0]))
    expect(ed.commands.toggleBulletList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p('x'), ul(li(p('b'))))))
    expect(ed.state.selection).toEqual(carets([[0, 0, 0, 0], 0], [[2, 0, 0, 0], 0]))
  })
})

describe('sinkListItem', () => {
  it('nests an item into a new sublist of the previous item', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')), li(p('c')))), caret([0, 1, 0, 0], 1))
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b')))), li(p('c'))))))
    expect(ed.state.selection).toEqual(caret([0, 0, 1, 0, 0, 0], 1))
  })

  it('appends to the sublist the previous item already has', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('x')))), li(p('b')))), caret([0, 1, 0, 0]))
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('x')), li(p('b'))))))))
  })

  it('a nested ordered list starts at 1', () => {
    const { ed } = setup(docOf(ol(3, li(p('a')), li(p('b')))), caret([0, 1, 0, 0]))
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ol(3, li(p('a'), ol(1, li(p('b'))))))))
  })

  it('sinks every covered item', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')), li(p('c')))), sel([0, 1, 0, 0], 0, [0, 2, 0, 0], 1))
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b')), li(p('c'))))))))
  })

  it('is a no-op on the first item', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')))), caret([0, 0, 0, 0]))
    const before = ed.state
    expect(ed.can().sinkListItem()).toBe(false)
    expect(ed.commands.sinkListItem()).toBe(false)
    expect(ed.state).toBe(before)
  })

  it('works in task lists', () => {
    const { ed } = setup(docOf(tl(ti(false, p('a')), ti(true, p('b')))), caret([0, 1, 0, 0]))
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a'), tl(ti(true, p('b'))))))))
  })

  it('sinks at every range; one undo restores doc and selection', () => {
    const start = docOf(ul(li(p('a')), li(p('b'))), p('x'), ul(li(p('c')), li(p('d'))))
    const { ed } = setup(start, carets([[0, 1, 0, 0], 1], [[2, 1, 0, 0], 0]))
    const before = ed.state
    expect(ed.commands.sinkListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(
      shape(docOf(ul(li(p('a'), ul(li(p('b'))))), p('x'), ul(li(p('c'), ul(li(p('d'))))))),
    )
    expect(ed.state.selection).toEqual(carets([[0, 0, 1, 0, 0, 0], 1], [[2, 0, 1, 0, 0, 0], 0]))
    ed.commands.undo()
    expect(shape(ed.state.doc as never)).toEqual(shape(before.doc as never))
    expect(ed.state.selection).toEqual(before.selection)
  })
})

describe('liftListItem', () => {
  it('outdents a nested item after its parent item', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')))), li(p('c')))), caret([0, 0, 1, 0, 0, 0], 1))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b')), li(p('c'))))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 1))
  })

  it('the items after the lifted one become its sublist', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')), li(p('c')), li(p('d')))))), caret([0, 0, 1, 1, 0, 0]))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(
      shape(docOf(ul(li(p('a'), ul(li(p('b')))), li(p('c'), ul(li(p('d'))))))),
    )
  })

  it("the parent item's blocks after the sublist follow the lifted item", () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b'))), p('tail')))), caret([0, 0, 1, 0, 0, 0]))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'), p('tail'))))))
  })

  it('at the top level unwraps the item into a paragraph, splitting the list', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p('b')), li(p('c')))), caret([0, 1, 0, 0], 1))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p('b'), ul(li(p('c'))))))
    expect(ed.state.selection).toEqual(caret([1, 0], 1))
  })

  it('unwrapping an item keeps its sublist as a list after it', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')))))), caret([0, 0, 0, 0]))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(p('a'), ul(li(p('b'))))))
  })

  it('unwraps an ordered list item and keeps the remaining list start', () => {
    const { ed } = setup(docOf(ol(1, li(p('a')), li(p('b')))), caret([0, 0, 0, 0]))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(p('a'), ol(1, li(p('b'))))))
  })

  it('is false outside a list', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    expect(ed.commands.liftListItem()).toBe(false)
  })

  it('one undo restores the doc and the selection', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')), li(p('c')))))), caret([0, 0, 1, 0, 0, 0], 1))
    const before = ed.state
    ed.commands.liftListItem()
    ed.commands.undo()
    expect(shape(ed.state.doc as never)).toEqual(shape(before.doc as never))
    expect(ed.state.selection).toEqual(before.selection)
  })
})

describe('splitListItem', () => {
  it('splits an item in the middle of its text', () => {
    const { ed } = setup(docOf(ul(li(p('ab')))), caret([0, 0, 0, 0], 1))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0], 0))
  })

  it('at the end of an item creates an empty item', () => {
    const { ed } = setup(docOf(ul(li(p('a')))), caret([0, 0, 0, 0], 1))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p())))))
  })

  it('keeps the sublist with the text after the caret', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')))))), caret([0, 0, 0, 0], 1))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p(), ul(li(p('b'))))))))
  })

  it('a new task item is unchecked', () => {
    const { ed } = setup(docOf(tl(ti(true, p('ab')))), caret([0, 0, 0, 0], 1))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(true, p('a')), ti(false, p('b'))))))
  })

  it('deletes a selection first', () => {
    const { ed } = setup(docOf(ul(li(p('abc')))), sel([0, 0, 0, 0], 1, [0, 0, 0, 0], 2))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('c'))))))
  })

  it('in an empty top-level item lifts it out into a paragraph', () => {
    const { ed } = setup(docOf(ul(li(p('a')), li(p()))), caret([0, 1, 0, 0]))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p())))
    expect(ed.state.selection).toEqual(caret([1, 0]))
  })

  it('in an empty nested item outdents it', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p()))))), caret([0, 0, 1, 0, 0, 0]))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p())))))
  })

  it('an empty last paragraph after a sublist becomes its own item', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b'))), p()))), caret([0, 0, 2, 0]))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b')))), li(p())))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0]))
  })

  it('is false outside a list', () => {
    const { ed } = setup(docOf(p('a')), caret([0, 0]))
    expect(ed.commands.splitListItem()).toBe(false)
  })

  it('splits at every range', () => {
    const { ed } = setup(docOf(ul(li(p('ab')), li(p('cd')))), carets([[0, 0, 0, 0], 1], [[0, 1, 0, 0], 1]))
    expect(ed.commands.splitListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b')), li(p('c')), li(p('d'))))))
    expect(ed.state.selection).toEqual(carets([[0, 1, 0, 0], 0], [[0, 3, 0, 0], 0]))
  })
})

describe('toggleTaskChecked', () => {
  it('toggles the task item holding the caret', () => {
    const { ed } = setup(docOf(tl(ti(false, p('a')))), caret([0, 0, 0, 0]))
    expect(ed.commands.toggleTaskChecked()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(true, p('a'))))))
    expect(ed.commands.toggleTaskChecked()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a'))))))
  })

  it('toggles the item at a path and keeps the selection', () => {
    const { ed } = setup(docOf(tl(ti(false, p('a')), ti(false, p('b')))), caret([0, 0, 0, 0], 1))
    expect(ed.commands.toggleTaskChecked([0, 1])).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a')), ti(true, p('b'))))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0, 0], 1))
  })

  it('with several items: all checked unless all already are', () => {
    const { ed } = setup(docOf(tl(ti(true, p('a')), ti(false, p('b')))), sel([0, 0, 0, 0], 0, [0, 1, 0, 0], 1))
    expect(ed.commands.toggleTaskChecked()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(true, p('a')), ti(true, p('b'))))))
    expect(ed.commands.toggleTaskChecked()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a')), ti(false, p('b'))))))
  })

  it('is false outside a task item', () => {
    const { ed } = setup(docOf(ul(li(p('a')))), caret([0, 0, 0, 0]))
    expect(ed.commands.toggleTaskChecked()).toBe(false)
    expect(ed.commands.toggleTaskChecked([0, 0])).toBe(false)
  })
})

describe('joining adjacent lists', () => {
  it('two lists of the same type made adjacent by a delete join', () => {
    const { ed, intent } = setup(docOf(ul(li(p('a'))), p(), ul(li(p('b')))), caret([1, 0]))
    intent('deleteContentBackward')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
  })

  it('lists of different types stay apart', () => {
    const { ed } = setup(docOf(ul(li(p('a'))), ol(1, li(p('b')))))
    expect(ed.state.doc.children.map((b) => b.type)).toEqual(['bulletList', 'orderedList'])
  })

  it('ordered lists join only with the same start', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent(docOf(ol(1, li(p('a'))), ol(1, li(p('b'))), ol(5, li(p('c')))))
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ol(1, li(p('a')), li(p('b'))), ol(5, li(p('c'))))))
  })

  it('setContent joins adjacent lists; the initial content is kept as given', () => {
    const { ed } = setup(docOf(ul(li(p('a'))), ul(li(p('b')))))
    expect(ed.state.doc.children.map((b) => b.type)).toEqual(['bulletList', 'bulletList'])
    ed.setContent('<ul><li>a</li></ul><ul><li>b</li></ul>')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b'))))))
  })

  it('a join deep inside the doc, and several at once', () => {
    const { ed, intent } = setup(docOf(quote(ul(li(p('a'), ol(1, li(p('b'))), p(), ol(1, li(p('c'))))))), caret([0, 0, 0, 2, 0]))
    intent('deleteContentBackward')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(quote(ul(li(p('a'), ol(1, li(p('b')), li(p('c')))))))))
    ed.setContent(docOf(ul(li(p('a'))), ul(li(p('b'))), ul(li(p('c'))), tl(ti(false, p('d'))), tl(ti(true, p('e')))))
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a')), li(p('b')), li(p('c'))), tl(ti(false, p('d')), ti(true, p('e'))))))
  })

  it('the join is part of the same undo step', () => {
    const { ed, intent } = setup(docOf(ul(li(p('a'))), p(), ul(li(p('b')))), caret([1, 0]))
    intent('deleteContentBackward')
    ed.commands.undo()
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'))), p(), ul(li(p('b'))))))
    expect(ed.state.selection).toEqual(caret([1, 0]))
  })
})

describe('structure helpers stay valid inside other containers', () => {
  it('unwraps an item of a list inside a quote into the quote', () => {
    const { ed } = setup(docOf(quote(ul(li(p('a'))))), caret([0, 0, 0, 0, 0]))
    expect(ed.commands.liftListItem()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(quote(p('a')))))
  })

  it('wraps a paragraph inside a quote', () => {
    const { ed } = setup(docOf(quote(p('a'))), caret([0, 0, 0]))
    expect(ed.commands.toggleBulletList()).toBe(true)
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(quote(ul(li(p('a')))))))
  })
})
