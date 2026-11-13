// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { nodeText } from '@penline/core'
import { docOf, li, ol, p, setup, shape, ti, tl, ul } from './helpers'

describe('HTML parse', () => {
  it('parses ul, ol and li; inline content of an li goes into a paragraph', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent('<ul><li>a</li><li><p>b</p></li></ul><ol start="3"><li>c</li></ol><ol><li>d</li></ol>')
    expect(shape(ed.state.doc as never)).toEqual(
      shape(docOf(ul(li(p('a')), li(p('b'))), ol(3, li(p('c'))), ol(1, li(p('d'))))),
    )
  })

  it('keeps a nested list inside its item', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(ul(li(p('a'), ul(li(p('b')))), li(p('c'))))))
  })

  it('parses penline / Tiptap task markup', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p></li>' +
        '<li data-type="taskItem" data-checked="false"><p>b</p></li><li data-type="taskItem"><p>c</p></li></ul>',
    )
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(true, p('a')), ti(false, p('b')), ti(false, p('c'))))))
  })

  it('parses GitHub task markup (a leading checkbox in each li)', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent(
      '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked disabled> done</li>' +
        '<li class="task-list-item"><input type="checkbox" disabled> todo</li></ul>',
    )
    const doc = ed.state.doc
    expect(doc.children.map((b) => b.type)).toEqual(['taskList'])
    const items = doc.children[0]!.children as unknown as { type: string; data: { checked?: boolean } }[]
    expect(items.map((i) => [i.type, i.data.checked])).toEqual([
      ['taskItem', true],
      ['taskItem', false],
    ])
  })

  it('a plain ul whose li start with a checkbox is a task list', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent('<ul><li><input type="checkbox" checked>x</li></ul>')
    expect(ed.state.doc.children[0]!.type).toBe('taskList')
  })

  it('a plain li inside a task list becomes an unchecked task item', () => {
    const { ed } = setup(docOf(p()))
    ed.setContent('<ul data-type="taskList"><li><p>a</p></li></ul>')
    expect(shape(ed.state.doc as never)).toEqual(shape(docOf(tl(ti(false, p('a'))))))
  })
})

describe('HTML render', () => {
  it('renders ul, ol (start only when not 1) and li', () => {
    const { ed } = setup(docOf(ul(li(p('a'))), ol(1, li(p('b'))), ol(4, li(p('c')))))
    expect(ed.getHTML()).toBe('<ul><li><p>a</p></li></ul><ol><li><p>b</p></li></ol><ol start="4"><li><p>c</p></li></ol>')
  })

  it('renders a task list with non-editable checkboxes, and parses its own output back', () => {
    const { ed } = setup(docOf(tl(ti(true, p('a')), ti(false, p('b')))))
    const html = ed.getHTML()
    expect(html).toBe(
      '<ul data-type="taskList">' +
        '<li data-type="taskItem" data-checked=""><label contenteditable="false"><input type="checkbox" checked="" disabled=""></label><div><p>a</p></div></li>' +
        '<li data-type="taskItem"><label contenteditable="false"><input type="checkbox" disabled=""></label><div><p>b</p></div></li>' +
        '</ul>',
    )
    const { ed: other } = setup(docOf(p()))
    other.setContent(html)
    expect(shape(other.state.doc as never)).toEqual(shape(docOf(tl(ti(true, p('a')), ti(false, p('b'))))))
  })

  it('merges HTMLAttributes first', () => {
    const { ed } = setup(docOf(ul(li(p('a')))))
    ed.setPluginOptions('bulletList', { HTMLAttributes: { class: 'x' } })
    ed.setPluginOptions('listItem', { HTMLAttributes: { class: 'y' } })
    expect(ed.getHTML()).toBe('<ul class="x"><li class="y"><p>a</p></li></ul>')
  })

  it('plain text puts every item on its own line', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ul(li(p('b')))), li(p('c')))))
    expect(nodeText(ed.state.doc.children[0] as never, ed.registry)).toBe('a\nb\nc')
  })
})

describe('isActive', () => {
  it('is true inside a list of that type at any depth', () => {
    const { ed } = setup(docOf(ul(li(p('a'), ol(1, li(p('b')))))), { ranges: [{ anchor: { path: [0, 0, 1, 0, 0, 0], offset: 0 }, focus: { path: [0, 0, 1, 0, 0, 0], offset: 0 } }], main: 0 })
    expect(ed.isActive('orderedList')).toBe(true)
    expect(ed.isActive('bulletList')).toBe(true)
    expect(ed.isActive('taskList')).toBe(false)
  })
})
