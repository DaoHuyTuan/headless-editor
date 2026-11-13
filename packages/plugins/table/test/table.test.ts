// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { createSelection, definePlugin, mainRange, nodeSelection, type Doc, type ElementNode, type Node, type Path, type Selection } from '@penline/core'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { bold } from '@penline/bold'
import { paragraph } from '@penline/paragraph'
import { table, tableCell, tableHeader, tablePlugins, tableRow } from '../src/index'

const p = (...children: (Node | string)[]): ElementNode =>
  el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))
const tbl = (...rows: ElementNode[]): ElementNode => el('table', ...rows)
const tr = (...cells: ElementNode[]): ElementNode => el('tableRow', ...cells)
const td = (...blocks: (ElementNode | string)[]): ElementNode =>
  el('tableCell', ...blocks.map((b) => (typeof b === 'string' ? p(b) : b)))
const th = (...blocks: (ElementNode | string)[]): ElementNode =>
  el('tableHeader', ...blocks.map((b) => (typeof b === 'string' ? p(b) : b)))
const caret = (path: Path, offset: number): Selection => sel(path, offset)
const carets = (...points: [Path, number][]): Selection =>
  createSelection(points.map(([path, offset]) => ({ anchor: { path, offset }, focus: { path, offset } })), 0)

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

function setup(content: Doc | string, selection?: Selection) {
  return createTestEditor({
    plugins: [paragraph, bold, ...tablePlugins],
    ...(typeof content === 'string' ? { content } : { doc: content }),
    ...(selection ? { selection } : {}),
  })
}
type Ed = ReturnType<typeof setup>

const shape = (ed: Ed) => stripIds(ed.state.doc)
const expectDoc = (ed: Ed, expected: Doc) => expect(shape(ed)).toEqual(stripIds(expected))

/** A 2x2 table: a b / c d. */
const grid = () => tbl(tr(td('a'), td('b')), tr(td('c'), td('d')))

/** Runs `run`, checks it applied, then that one undo restores the doc and selection. */
function expectUndoable(ed: Ed, run: () => boolean) {
  const before = shape(ed)
  const selBefore = ed.state.selection
  expect(run()).toBe(true)
  expect(shape(ed)).not.toEqual(before)
  expect(ed.commands.undo()).toBe(true)
  expect(shape(ed)).toEqual(before)
  expect(ed.state.selection).toEqual(selBefore)
}

/** Runs `run` and checks it did nothing: false, same doc, same selection. */
function expectNothing(ed: Ed, run: () => boolean) {
  const before = ed.state
  expect(run()).toBe(false)
  expect(ed.state.doc).toBe(before.doc)
  expect(ed.state.selection).toEqual(before.selection)
}

describe('schema', () => {
  it('exports the four node plugins in order', () => {
    expect(tablePlugins.map((pl) => pl.name)).toEqual(['table', 'tableRow', 'tableCell', 'tableHeader'])
    expect([table, tableRow, tableCell, tableHeader]).toEqual([...tablePlugins])
  })

  it('none of the four is a textblock, cells are isolating', () => {
    const ed = setup(doc(p('')))
    for (const name of ['table', 'tableRow', 'tableCell', 'tableHeader']) expect(ed.registry.isTextblock(name)).toBe(false)
    expect(ed.registry.isIsolating('tableCell')).toBe(true)
    expect(ed.registry.isIsolating('tableHeader')).toBe(true)
    expect(ed.registry.isIsolating('table')).toBe(false)
  })

  it('an empty table is filled with a row holding a cell holding a paragraph', () => {
    const ed = setup(doc(el('table')))
    expectDoc(ed, doc(tbl(tr(td(p(''))))))
  })

  it('a row mixes cells and headers', () => {
    const ed = setup(doc(tbl(tr(th('A'), td('b')))))
    expectDoc(ed, doc(tbl(tr(th('A'), td('b')))))
  })

  it('a table is a block: it is not allowed inside a paragraph, a cell holds blocks', () => {
    const ed = setup(doc(tbl(tr(td(p('a'), tbl(tr(td('in'))))))))
    expectDoc(ed, doc(tbl(tr(td(p('a'), tbl(tr(td('in'))))))))
  })
})

describe('width (normalize hook)', () => {
  it('pads a short row with empty cells on load', () => {
    const ed = setup(doc(tbl(tr(td('a'), td('b'), td('c')), tr(td('d')))))
    expectDoc(ed, doc(tbl(tr(td('a'), td('b'), td('c')), tr(td('d'), td(''), td('')))))
  })

  it('pads an all-header row with headers, a mixed one with cells', () => {
    const ed = setup(doc(tbl(tr(th('A')), tr(th('B'), td('b')), tr(th('C')))))
    expectDoc(ed, doc(tbl(tr(th('A'), th('')), tr(th('B'), td('b')), tr(th('C'), th('')))))
  })

  it('leaves a rectangular table alone (no ops)', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 0))
    const before = ed.state.doc
    ed.commands.insertText('x')
    expectDoc(ed, doc(tbl(tr(td('xa'), td('b')), tr(td('c'), td('d')))))
    expect(ed.state.doc).not.toBe(before)
  })

  it('pads a pasted ragged table', () => {
    const ed = setup(doc(p('')), caret([0, 0], 0))
    const t = ed.createTransaction()
    t.insertFragment([tbl(tr(td('a'), td('b')), tr(td('c')))])
    ed.dispatch(t)
    const out = ed.state.doc.children.find((b) => b.type === 'table')!
    expect(stripIds(out)).toEqual(stripIds(tbl(tr(td('a'), td('b')), tr(td('c'), td('')))))
  })

  it('pads a row an edit made short, keeping every cell', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 0))
    const t = ed.createTransaction()
    t.removeNode([0, 1, 1])
    ed.dispatch(t)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('')))))
  })
})

describe('width after edits (the hook runs on the tables an edit touched)', () => {
  const pasteHTML = (ed: Ed, html: string) => {
    const dataTransfer = { getData: (type: string) => (type === 'text/html' ? html : '') } as unknown as DataTransfer
    return ed.handleIntent({ inputType: 'insertFromPaste', data: null, range: mainRange(ed.state.selection!), dataTransfer })
  }

  it('a wider row inserted into a table pads the other rows; undo and redo keep it consistent', () => {
    const ed = setup(doc(grid(), p('x')), caret([1, 0], 0))
    const before = shape(ed)
    const t = ed.createTransaction()
    t.insertNode([0, 2], tr(td('e'), td('f'), td('g')))
    ed.dispatch(t)
    const padded = doc(tbl(tr(td('a'), td('b'), td('')), tr(td('c'), td('d'), td('')), tr(td('e'), td('f'), td('g'))), p('x'))
    expectDoc(ed, padded)
    expect(ed.commands.undo()).toBe(true)
    expect(shape(ed)).toEqual(before)
    expect(ed.commands.redo()).toBe(true)
    expectDoc(ed, padded)
  })

  it('a short row moved from one table into a wider one is padded there', () => {
    const ed = setup(doc(tbl(tr(td('a'), td('b'))), tbl(tr(td('c')), tr(td('d')))), caret([0, 0, 0, 0, 0], 0))
    const t = ed.createTransaction()
    t.apply({ type: 'move_node', path: [1, 1], newPath: [0, 1] })
    ed.dispatch(t)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td('d'), td(''))), tbl(tr(td('c')))))
  })

  it('removing a row leaves the other rows as they are (never shrinks a row)', () => {
    const ed = setup(doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('d')), tr(td('e'), td('f')))), caret([0, 0, 0, 0, 0], 0))
    const t = ed.createTransaction()
    t.removeNode([0, 1])
    ed.dispatch(t)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td('e'), td('f')))))
  })

  it('a cell removed in a table nested in a cell pads that nested table', () => {
    const inner = () => tbl(tr(td('i'), td('j')), tr(td('k'), td('l')))
    const ed = setup(doc(tbl(tr(td(inner()), td('o')))), caret([0, 0, 1, 0, 0], 0))
    const t = ed.createTransaction()
    t.removeNode([0, 0, 0, 0, 1, 1])
    ed.dispatch(t)
    expectDoc(ed, doc(tbl(tr(td(tbl(tr(td('i'), td('j')), tr(td('k'), td('')))), td('o')))))
  })

  it('a ragged table pasted as HTML is padded; one undo removes it', () => {
    const ed = setup(doc(p('x')), caret([0, 0], 1))
    expectUndoable(ed, () => pasteHTML(ed, '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>'))
    pasteHTML(ed, '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>')
    const out = ed.state.doc.children.find((b) => b.type === 'table')!
    expect(stripIds(out)).toEqual(stripIds(tbl(tr(td('a'), td('b')), tr(td('c'), td('')))))
  })

  it('undo of a cell removal restores the row; redo pads it again', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 0))
    const t = ed.createTransaction()
    t.removeNode([0, 1, 1])
    ed.dispatch(t)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('')))))
    expect(ed.commands.undo()).toBe(true)
    expectDoc(ed, doc(grid()))
    expect(ed.commands.redo()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('')))))
  })
})

describe('HTML', () => {
  it('renders table > tbody > tr > td/th > p', () => {
    const ed = setup(doc(tbl(tr(th('A'), td('b')))))
    expect(ed.getHTML()).toBe('<table><tbody><tr><th><p>A</p></th><td><p>b</p></td></tr></tbody></table>')
  })

  it('merges options.HTMLAttributes into each element', () => {
    const ed = createTestEditor({
      plugins: [
        paragraph,
        table.configure({ HTMLAttributes: { class: 't' } }),
        tableRow.configure({ HTMLAttributes: { class: 'r' } }),
        tableCell.configure({ HTMLAttributes: { class: 'c' } }),
        tableHeader.configure({ HTMLAttributes: { class: 'h' } }),
      ],
      doc: doc(tbl(tr(th('A'), td('b')))),
    })
    expect(ed.getHTML()).toBe(
      '<table class="t"><tbody><tr class="r"><th class="h"><p>A</p></th><td class="c"><p>b</p></td></tr></tbody></table>',
    )
  })

  it('parses a plain table (the parser adds the tbody)', () => {
    const ed = setup('<table><tr><td>a</td><td><p>b</p></td></tr></table>')
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')))))
  })

  it('parses thead rows into header cells, th anywhere into headers, tfoot rows as rows', () => {
    const ed = setup(
      '<table><thead><tr><th>A</th><td>B</td></tr></thead>' +
        '<tbody><tr><th>1</th><td>2</td></tr></tbody><tfoot><tr><td>f</td><td>g</td></tr></tfoot></table>',
    )
    expectDoc(ed, doc(tbl(tr(th('A'), th('B')), tr(th('1'), td('2')), tr(td('f'), td('g')))))
  })

  it('keeps marks and several blocks in a cell', () => {
    const ed = setup('<table><tr><td>plain <b>bold</b><p>second</p></td></tr></table>')
    expectDoc(ed, doc(tbl(tr(td(p('plain ', txt('bold', 'bold')), p('second'))))))
  })

  it('pads ragged rows (colspan, rowspan) and keeps every text', () => {
    const ed = setup('<table><tr><td colspan="2">wide</td></tr><tr><td>a</td><td>b</td></tr></table>')
    expectDoc(ed, doc(tbl(tr(td('wide'), td('')), tr(td('a'), td('b')))))
  })

  it('puts a caption before the table as a paragraph, keeping the header row first', () => {
    const ed = setup(
      '<table><caption>Cap <b>bold</b></caption><thead><tr><th>A</th><th>B</th></tr></thead>' +
        '<tbody><tr><td>a</td><td>b</td></tr></tbody></table>',
    )
    expectDoc(ed, doc(p('Cap ', txt('bold', 'bold')), tbl(tr(th('A'), th('B')), tr(td('a'), td('b')))))
  })

  it('a caption alone leaves an empty table and its text before it', () => {
    const ed = setup('<p>x</p><table><caption>Cap</caption></table>')
    expectDoc(ed, doc(p('x'), p('Cap'), tbl(tr(td('')))))
  })

  it('a pasted caption goes before the pasted table; one undo removes both', () => {
    const ed = setup(doc(p('x')), caret([0, 0], 1))
    const dataTransfer = {
      getData: (type: string) =>
        type === 'text/html' ? '<table><caption>Cap</caption><tr><th>A</th></tr><tr><td>a</td></tr></table>' : '',
    } as unknown as DataTransfer
    expectUndoable(ed, () =>
      ed.handleIntent({ inputType: 'insertFromPaste', data: null, range: mainRange(ed.state.selection!), dataTransfer }),
    )
    ed.handleIntent({ inputType: 'insertFromPaste', data: null, range: mainRange(ed.state.selection!), dataTransfer })
    const blocks = shape(ed) as { children: { type: string }[] }
    const at = blocks.children.findIndex((b) => b.type === 'table')
    expect(stripIds(ed.state.doc.children[at - 1]!)).toEqual(stripIds(p('Cap')))
    expect(stripIds(ed.state.doc.children[at]!)).toEqual(stripIds(tbl(tr(th('A')), tr(td('a')))))
  })

  it('a td in a table nested inside a thead cell is a plain cell', () => {
    const ed = setup('<table><thead><tr><td>H<table><tr><td>in</td></tr></table></td></tr></thead></table>')
    expectDoc(ed, doc(tbl(tr(th(p('H'), tbl(tr(td('in'))))))))
  })

  it('parses a table copied from Google Docs', () => {
    const html =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><div dir="ltr" style="margin-left:0pt;" align="left">' +
      '<table style="border:none;border-collapse:collapse;"><colgroup><col width="100" /><col width="100" /></colgroup><tbody>' +
      '<tr style="height:0pt"><td style="border-left:solid #000000 1pt;vertical-align:top;padding:5pt 5pt 5pt 5pt;overflow:hidden;overflow-wrap:break-word;">' +
      '<p dir="ltr" style="line-height:1.2;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial;font-weight:400;">one</span></p></td>' +
      '<td style="vertical-align:top;"><p dir="ltr" style="line-height:1.2;"><span style="font-size:11pt;font-weight:700;">two</span></p></td></tr>' +
      '<tr style="height:0pt"><td><p dir="ltr"><span>three</span></p></td><td><br /></td></tr>' +
      '</tbody></table></div></b>'
    const ed = setup(html)
    expectDoc(ed, doc(tbl(tr(td('one'), td(p(txt('two', 'bold')))), tr(td('three'), td('')))))
  })

  it('parses a table copied from Word', () => {
    const html =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment-->' +
      '<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0 style="border-collapse:collapse;border:none">' +
      '<tr style="mso-yfti-irow:0"><td width=301 valign=top style="width:225.4pt;border:solid windowtext 1.0pt">' +
      '<p class=MsoNormal>Hello<o:p></o:p></p></td><td width=301 valign=top><p class=MsoNormal><b>World</b><o:p></o:p></p></td></tr>' +
      '<tr><td><p class=MsoNormal><o:p>&nbsp;</o:p></p></td><td><p class=MsoNormal>x<o:p></o:p></p></td></tr>' +
      '</table><!--EndFragment--></body></html>'
    const ed = setup(html)
    const out = shape(ed) as { children: { type: string; children: { children: unknown[] }[] }[] }
    expect(out.children.map((b) => b.type)).toEqual(['table'])
    expect(out.children[0]!.children.map((r) => r.children.length)).toEqual([2, 2])
    expect(ed.getHTML()).toContain('<td><p>Hello</p></td><td><p><strong>World</strong></p></td>')
    expect(ed.getHTML()).toContain('<td><p>x</p></td>')
  })

  it('pastes an HTML table from outside into a paragraph', () => {
    const ed = setup(doc(p('x')), caret([0, 0], 1))
    const dataTransfer = {
      getData: (type: string) => (type === 'text/html' ? '<table><tr><td>a</td><td>b</td></tr></table>' : ''),
    } as unknown as DataTransfer
    expect(
      ed.handleIntent({ inputType: 'insertFromPaste', data: null, range: mainRange(ed.state.selection!), dataTransfer }),
    ).toBe(true)
    const out = shape(ed) as { children: { type: string }[] }
    expect(out.children.map((b) => b.type)).toContain('table')
    expect(ed.getHTML()).toContain('<table><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table>')
  })
})

describe('headless view', () => {
  it('mounts valid table DOM: table > tbody > tr > td > p, no wrapper', () => {
    const ed = setup(doc(tbl(tr(th('A'), td('b')), tr(td('c'), td('d')))))
    const root = document.createElement('div')
    document.body.append(root)
    ed.mount(root)
    const tableEl = root.querySelector('table')!
    expect(tableEl).not.toBeNull()
    expect(root.querySelectorAll('table > tbody > tr')).toHaveLength(2)
    expect(root.querySelectorAll('table > tbody > tr > th > p')).toHaveLength(1)
    expect(root.querySelectorAll('table > tbody > tr > td > p')).toHaveLength(3)
    ed.unmount()
  })
})

describe('insertTable', () => {
  it('inserts a 3x3 table by default and puts the caret in its first cell', () => {
    const ed = setup(doc(p('ab')), caret([0, 0], 2))
    expect(ed.commands.insertTable()).toBe(true)
    const out = ed.state.doc.children
    expect(out[0]!.type).toBe('paragraph')
    const t = out[1] as ElementNode
    expect(t.type).toBe('table')
    expect(t.children!.map((r) => (r as ElementNode).children!.map((c) => (c as ElementNode).type))).toEqual([
      ['tableCell', 'tableCell', 'tableCell'],
      ['tableCell', 'tableCell', 'tableCell'],
      ['tableCell', 'tableCell', 'tableCell'],
    ])
    expect(ed.state.selection).toEqual(caret([1, 0, 0, 0, 0], 0))
  })

  it('takes rows, cols and a header row', () => {
    const ed = setup(doc(p('')), caret([0, 0], 0))
    expect(ed.commands.insertTable({ rows: 2, cols: 1, withHeaderRow: true })).toBe(true)
    const t = ed.state.doc.children.find((b) => b.type === 'table') as ElementNode
    expect(stripIds(t)).toEqual(stripIds(tbl(tr(th('')), tr(td('')))))
  })

  it('is undoable', () => {
    const ed = setup(doc(p('ab')), caret([0, 0], 1))
    expectUndoable(ed, () => ed.commands.insertTable({ rows: 1, cols: 2 }))
  })

  it('refuses sizes below 1 or not integers', () => {
    const ed = setup(doc(p('ab')), caret([0, 0], 1))
    expectNothing(ed, () => ed.commands.insertTable({ rows: 0 }))
    expectNothing(ed, () => ed.commands.insertTable({ cols: 1.5 }))
    expect(ed.can().insertTable({ rows: 0 })).toBe(false)
    expect(ed.can().insertTable()).toBe(true)
  })

  it('inserts one table per range, each with its own ids', () => {
    const ed = setup(doc(p('a'), p('b')), carets([[0, 0], 1], [[1, 0], 1]))
    expect(ed.commands.insertTable({ rows: 1, cols: 1 })).toBe(true)
    const tables = ed.state.doc.children.filter((b) => b.type === 'table') as ElementNode[]
    expect(tables).toHaveLength(2)
    expect(tables[0]!.id).not.toBe(tables[1]!.id)
    const sel = ed.state.selection!
    expect(sel.ranges).toHaveLength(2)
    for (const r of sel.ranges) expect(ed.state.doc.children[r.anchor.path[0]!]!.type).toBe('table')
  })
})

describe('Tab and Shift-Tab', () => {
  it('Tab selects the content of the next cell', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 1))
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.selection).toEqual(sel([0, 0, 1, 0, 0], 0, [0, 0, 1, 0, 0], 1))
  })

  it('Tab goes from the end of a row to the start of the next', () => {
    const ed = setup(doc(grid()), caret([0, 0, 1, 0, 0], 0))
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.selection).toEqual(sel([0, 1, 0, 0, 0], 0, [0, 1, 0, 0, 0], 1))
  })

  it('Tab selects every block of a cell holding several', () => {
    const ed = setup(doc(tbl(tr(td('a'), td(p('b1'), p('b2'))))), caret([0, 0, 0, 0, 0], 0))
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.selection).toEqual(sel([0, 0, 1, 0, 0], 0, [0, 0, 1, 1, 0], 2))
  })

  it('Tab in the last cell adds a row and goes into its first cell; one undo removes it', () => {
    const ed = setup(doc(grid(), p('after')), caret([0, 1, 1, 0, 0], 1))
    expectUndoable(ed, () => ed.runKeymap('Tab'))
    expect(ed.runKeymap('Tab')).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('d')), tr(td(''), td(''))), p('after')))
    expect(ed.state.selection).toEqual(caret([0, 2, 0, 0, 0], 0))
  })

  it('Shift-Tab selects the content of the previous cell, across rows', () => {
    const ed = setup(doc(grid()), caret([0, 1, 0, 0, 0], 0))
    expect(ed.runKeymap('Shift-Tab')).toBe(true)
    expect(ed.state.selection).toEqual(sel([0, 0, 1, 0, 0], 0, [0, 0, 1, 0, 0], 1))
  })

  it('Shift-Tab in the first cell is consumed and does nothing', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 1))
    const before = ed.state
    expect(ed.runKeymap('Shift-Tab')).toBe(true)
    expect(ed.state.doc).toBe(before.doc)
    expect(ed.state.selection).toEqual(before.selection)
  })

  it('outside a table Tab and Shift-Tab fall through', () => {
    const ed = setup(doc(p('a'), grid()), caret([0, 0], 1))
    expect(ed.runKeymap('Tab')).toBe(false)
    expect(ed.runKeymap('Shift-Tab')).toBe(false)
  })

  it('moves every range in a table, leaves the others', () => {
    const ed = setup(doc(grid(), p('x')), carets([[0, 0, 0, 0, 0], 0], [[0, 1, 0, 0, 0], 0], [[1, 0], 1]))
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.selection!.ranges).toEqual([
      { anchor: { path: [0, 0, 1, 0, 0], offset: 0 }, focus: { path: [0, 0, 1, 0, 0], offset: 1 } },
      { anchor: { path: [0, 1, 1, 0, 0], offset: 0 }, focus: { path: [0, 1, 1, 0, 0], offset: 1 } },
      { anchor: { path: [1, 0], offset: 1 }, focus: { path: [1, 0], offset: 1 } },
    ])
  })

  describe('cells without editable text', () => {
    const atom = definePlugin({ name: 'atom', node: { kind: 'block', atom: true } })
    const img = (): ElementNode => ({ id: 'img', type: 'atom', data: {} })
    const setupAtoms = (content: Doc, selection: Selection) =>
      createTestEditor({ plugins: [paragraph, atom, ...tablePlugins], doc: content, selection })

    it('Tab node-selects the first atom of a cell holding no text, and Tab goes on from there', () => {
      const ed = setupAtoms(doc(tbl(tr(td('a'), td(img()), td('c')))), caret([0, 0, 0, 0, 0], 0))
      expect(ed.runKeymap('Tab')).toBe(true)
      expect(ed.state.selection).toEqual(nodeSelection(ed.state.doc, ed.registry, [0, 0, 1, 0]))
      expect(ed.runKeymap('Tab')).toBe(true)
      expect(ed.state.selection).toEqual(sel([0, 0, 2, 0, 0], 0, [0, 0, 2, 0, 0], 1))
      expect(ed.runKeymap('Shift-Tab')).toBe(true)
      expect(ed.runKeymap('Shift-Tab')).toBe(true)
      expect(ed.state.selection).toEqual(sel([0, 0, 0, 0, 0], 0, [0, 0, 0, 0, 0], 1))
    })

    it('with several ranges such a cell is skipped (a node range is always alone)', () => {
      const ed = setupAtoms(
        doc(tbl(tr(td('a'), td(img()), td('c')), tr(td('d'), td('e'), td('f')))),
        carets([[0, 0, 0, 0, 0], 0], [[0, 1, 0, 0, 0], 0]),
      )
      expect(ed.runKeymap('Tab')).toBe(true)
      expect(ed.state.selection!.ranges).toEqual([
        { anchor: { path: [0, 0, 2, 0, 0], offset: 0 }, focus: { path: [0, 0, 2, 0, 0], offset: 1 } },
        { anchor: { path: [0, 1, 1, 0, 0], offset: 0 }, focus: { path: [0, 1, 1, 0, 0], offset: 1 } },
      ])
    })

    it('commands work on a node-selected atom in a cell', () => {
      const ed = setupAtoms(doc(tbl(tr(td('a'), td(img())))), caret([0, 0, 0, 0, 0], 0))
      const t = ed.createTransaction()
      t.setSelection(nodeSelection(ed.state.doc, ed.registry, [0, 0, 1, 0]))
      ed.dispatch(t)
      expect(ed.state.selection!.ranges[0]!.node).toEqual([0, 0, 1, 0])
      expect(ed.commands.addRowAfter()).toBe(true)
      expect((ed.state.doc.children[0] as ElementNode).children).toHaveLength(2)
    })
  })

  it('in a nested table moves between the inner cells', () => {
    const inner = tbl(tr(td('i'), td('j')))
    const ed = setup(doc(tbl(tr(td(inner), td('o')))), caret([0, 0, 0, 0, 0, 0, 0, 0], 0))
    expect(ed.runKeymap('Tab')).toBe(true)
    expect(ed.state.selection).toEqual(sel([0, 0, 0, 0, 0, 1, 0, 0], 0, [0, 0, 0, 0, 0, 1, 0, 0], 1))
  })
})

describe('rows', () => {
  it('addRowAfter adds an empty row of the table width below the caret row', () => {
    const ed = setup(doc(grid()), caret([0, 0, 1, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.addRowAfter())
    expect(ed.commands.addRowAfter()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td(''), td('')), tr(td('c'), td('d')))))
    expect(ed.state.selection).toEqual(caret([0, 0, 1, 0, 0], 1))
  })

  it('addRowBefore adds the row above; the caret follows its text', () => {
    const ed = setup(doc(grid()), caret([0, 0, 1, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.addRowBefore())
    expect(ed.commands.addRowBefore()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td(''), td('')), tr(td('a'), td('b')), tr(td('c'), td('d')))))
    expect(ed.state.selection).toEqual(caret([0, 1, 1, 0, 0], 1))
  })

  it('a row added after a header row has plain cells; a header column stays a header', () => {
    const ed = setup(doc(tbl(tr(th('A'), th('B')), tr(th('1'), td('2')))), caret([0, 0, 0, 0, 0], 0))
    expect(ed.commands.addRowAfter()).toBe(true)
    const t1 = ed.createTransaction()
    t1.setSelection(caret([0, 2, 1, 0, 0], 0))
    ed.dispatch(t1)
    expect(ed.commands.addRowAfter()).toBe(true)
    expectDoc(ed, doc(tbl(tr(th('A'), th('B')), tr(td(''), td('')), tr(th('1'), td('2')), tr(th(''), td('')))))
  })

  it('adds one row per distinct row of the ranges', () => {
    const ed = setup(doc(grid()), carets([[0, 0, 0, 0, 0], 0], [[0, 0, 1, 0, 0], 0], [[0, 1, 0, 0, 0], 0]))
    expect(ed.commands.addRowAfter()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td(''), td('')), tr(td('c'), td('d')), tr(td(''), td('')))))
  })

  it('deleteRow removes the caret row; the caret goes to the same column of the next row', () => {
    const ed = setup(doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('d')), tr(td('e'), td('f')))), caret([0, 1, 1, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.deleteRow())
    expect(ed.commands.deleteRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')), tr(td('e'), td('f')))))
    expect(ed.state.selection).toEqual(caret([0, 1, 1, 0, 0], 0))
  })

  it('deleteRow of the last row moves the caret to the previous row', () => {
    const ed = setup(doc(grid()), caret([0, 1, 0, 0, 0], 1))
    expect(ed.commands.deleteRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('b')))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0, 0, 0], 0))
  })

  it('deleteRow of the only row deletes the table', () => {
    const ed = setup(doc(p('x'), tbl(tr(td('a'), td('b'))), p('y')), caret([1, 0, 1, 0, 0], 0))
    expectUndoable(ed, () => ed.commands.deleteRow())
    expect(ed.commands.deleteRow()).toBe(true)
    expectDoc(ed, doc(p('x'), p('y')))
    expect(ed.state.selection).toEqual(caret([1, 0], 0))
  })

  it('deleteRow with two ranges in one row deletes it once', () => {
    const ed = setup(
      doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('d')), tr(td('e'), td('f')))),
      carets([[0, 0, 0, 0, 0], 0], [[0, 0, 1, 0, 0], 0]),
    )
    expect(ed.commands.deleteRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('c'), td('d')), tr(td('e'), td('f')))))
  })

  it('deleteRow with ranges in two rows deletes both', () => {
    const ed = setup(
      doc(tbl(tr(td('a'), td('b')), tr(td('c'), td('d')), tr(td('e'), td('f')))),
      carets([[0, 0, 0, 0, 0], 0], [[0, 2, 1, 0, 0], 0]),
    )
    expect(ed.commands.deleteRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('c'), td('d')))))
  })
})

describe('columns', () => {
  it('addColumnAfter adds a cell to every row right of the caret column', () => {
    const ed = setup(doc(tbl(tr(th('A'), th('B')), tr(td('c'), td('d')))), caret([0, 1, 0, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.addColumnAfter())
    expect(ed.commands.addColumnAfter()).toBe(true)
    expectDoc(ed, doc(tbl(tr(th('A'), th(''), th('B')), tr(td('c'), td(''), td('d')))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0, 0], 1))
  })

  it('addColumnBefore adds the column left of it; the caret follows its text', () => {
    const ed = setup(doc(grid()), caret([0, 1, 0, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.addColumnBefore())
    expect(ed.commands.addColumnBefore()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td(''), td('a'), td('b')), tr(td(''), td('c'), td('d')))))
    expect(ed.state.selection).toEqual(caret([0, 1, 1, 0, 0], 1))
  })

  it('adds one column per distinct column of the ranges', () => {
    const ed = setup(doc(grid()), carets([[0, 0, 0, 0, 0], 0], [[0, 1, 0, 0, 0], 0]))
    expect(ed.commands.addColumnAfter()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td(''), td('b')), tr(td('c'), td(''), td('d')))))
  })

  it('deleteColumn removes the caret column; the caret goes to the next cell of its row', () => {
    const ed = setup(doc(tbl(tr(td('a'), td('b'), td('c')), tr(td('d'), td('e'), td('f')))), caret([0, 1, 1, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.deleteColumn())
    expect(ed.commands.deleteColumn()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('c')), tr(td('d'), td('f')))))
    expect(ed.state.selection).toEqual(caret([0, 1, 1, 0, 0], 0))
  })

  it('deleteColumn of the last column moves the caret to the previous cell', () => {
    const ed = setup(doc(grid()), caret([0, 0, 1, 0, 0], 1))
    expect(ed.commands.deleteColumn()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a')), tr(td('c')))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0, 0, 0], 0))
  })

  it('deleteColumn of the only column deletes the table', () => {
    const ed = setup(doc(tbl(tr(td('a')), tr(td('b'))), p('y')), caret([0, 1, 0, 0, 0], 0))
    expect(ed.commands.deleteColumn()).toBe(true)
    expectDoc(ed, doc(p('y')))
    expect(ed.state.selection).toEqual(caret([0, 0], 0))
  })

  it('deleteColumn with two ranges in one column deletes it once', () => {
    const ed = setup(doc(tbl(tr(td('a'), td('b'), td('c')), tr(td('d'), td('e'), td('f')))), carets([[0, 0, 1, 0, 0], 0], [[0, 1, 1, 0, 0], 0]))
    expect(ed.commands.deleteColumn()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('a'), td('c')), tr(td('d'), td('f')))))
  })
})

describe('a range across cells acts on every row and column between its ends', () => {
  const big = () =>
    tbl(tr(td('a'), td('b'), td('c')), tr(td('d'), td('e'), td('f')), tr(td('g'), td('h'), td('i')))

  it('deleteRow deletes every spanned row; the caret goes to the row after them', () => {
    const ed = setup(doc(big()), sel([0, 1, 2, 0, 0], 1, [0, 0, 1, 0, 0], 0))
    expectUndoable(ed, () => ed.commands.deleteRow())
    expect(ed.commands.deleteRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('g'), td('h'), td('i')))))
    expect(ed.state.selection).toEqual(caret([0, 0, 1, 0, 0], 0))
  })

  it('deleteColumn deletes every spanned column', () => {
    const ed = setup(doc(big()), sel([0, 0, 0, 0, 0], 0, [0, 2, 1, 0, 0], 1))
    expect(ed.commands.deleteColumn()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td('c')), tr(td('f')), tr(td('i')))))
    expect(ed.state.selection).toEqual(caret([0, 2, 0, 0, 0], 0))
  })

  it('a span over every row or column deletes the table', () => {
    const ed = setup(doc(big(), p('z')), sel([0, 0, 1, 0, 0], 0, [0, 2, 1, 0, 0], 1))
    expect(ed.commands.deleteRow()).toBe(true)
    expectDoc(ed, doc(p('z')))
    const ed2 = setup(doc(big(), p('z')), sel([0, 1, 0, 0, 0], 0, [0, 1, 2, 0, 0], 1))
    expect(ed2.commands.deleteColumn()).toBe(true)
    expectDoc(ed2, doc(p('z')))
  })

  it('addRowAfter goes below the last spanned row, addRowBefore above the first', () => {
    const ed = setup(doc(big()), sel([0, 0, 0, 0, 0], 0, [0, 1, 0, 0, 0], 1))
    expect(ed.commands.addRowAfter()).toBe(true)
    expect(ed.commands.addRowBefore()).toBe(true)
    expectDoc(
      ed,
      doc(
        tbl(
          tr(td(''), td(''), td('')),
          tr(td('a'), td('b'), td('c')),
          tr(td('d'), td('e'), td('f')),
          tr(td(''), td(''), td('')),
          tr(td('g'), td('h'), td('i')),
        ),
      ),
    )
  })

  it('addColumnAfter goes right of the last spanned column, addColumnBefore left of the first', () => {
    const ed = setup(doc(tbl(tr(td('a'), td('b')))), sel([0, 0, 1, 0, 0], 1, [0, 0, 0, 0, 0], 0))
    expect(ed.commands.addColumnAfter()).toBe(true)
    expect(ed.commands.addColumnBefore()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td(''), td('a'), td('b'), td('')))))
  })
})

describe('deleteTable', () => {
  it('removes the table; the caret goes to the start of what follows', () => {
    const ed = setup(doc(p('x'), grid(), p('y')), caret([1, 1, 1, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.deleteTable())
    expect(ed.commands.deleteTable()).toBe(true)
    expectDoc(ed, doc(p('x'), p('y')))
    expect(ed.state.selection).toEqual(caret([1, 0], 0))
  })

  it('a last table goes to the end of what precedes', () => {
    const ed = setup(doc(p('x'), grid()), caret([1, 0, 0, 0, 0], 0))
    expect(ed.commands.deleteTable()).toBe(true)
    expectDoc(ed, doc(p('x')))
    expect(ed.state.selection).toEqual(caret([0, 0], 1))
  })

  it('an only table is replaced by an empty paragraph', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 0))
    expectUndoable(ed, () => ed.commands.deleteTable())
    expect(ed.commands.deleteTable()).toBe(true)
    expectDoc(ed, doc(p('')))
    expect(ed.state.selection).toEqual(caret([0, 0], 0))
  })

  it('deletes the innermost table holding the caret', () => {
    const ed = setup(doc(tbl(tr(td(tbl(tr(td('i')))), td('o')))), caret([0, 0, 0, 0, 0, 0, 0, 0], 0))
    expect(ed.commands.deleteTable()).toBe(true)
    expectDoc(ed, doc(tbl(tr(td(''), td('o')))))
    expect(ed.state.selection).toEqual(caret([0, 0, 0, 0, 0], 0))
  })

  it('outside a table every command does nothing', () => {
    const ed = setup(doc(p('a'), grid()), caret([0, 0], 1))
    for (const name of [
      'addRowBefore',
      'addRowAfter',
      'addColumnBefore',
      'addColumnAfter',
      'deleteRow',
      'deleteColumn',
      'deleteTable',
      'toggleHeaderRow',
      'goToNextCell',
      'goToPreviousCell',
    ] as const) {
      expectNothing(ed, () => ed.commands[name]())
      expect(ed.can()[name]()).toBe(false)
    }
  })
})

describe('toggleHeaderRow', () => {
  it('turns the first row into headers and back; the caret keeps its place', () => {
    const ed = setup(doc(grid()), caret([0, 0, 1, 0, 0], 1))
    expectUndoable(ed, () => ed.commands.toggleHeaderRow())
    expect(ed.commands.toggleHeaderRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(th('a'), th('b')), tr(td('c'), td('d')))))
    expect(ed.state.selection).toEqual(caret([0, 0, 1, 0, 0], 1))
    expect(ed.commands.toggleHeaderRow()).toBe(true)
    expectDoc(ed, doc(grid()))
  })

  it('works from any row and makes a mixed first row all headers', () => {
    const ed = setup(doc(tbl(tr(th('a'), td('b')), tr(td('c'), td('d')))), caret([0, 1, 0, 0, 0], 0))
    expect(ed.commands.toggleHeaderRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(th('a'), th('b')), tr(td('c'), td('d')))))
    expect(ed.state.selection).toEqual(caret([0, 1, 0, 0, 0], 0))
  })

  it('toggles once per table with several ranges in it', () => {
    const ed = setup(doc(grid()), carets([[0, 0, 0, 0, 0], 0], [[0, 1, 1, 0, 0], 0]))
    expect(ed.commands.toggleHeaderRow()).toBe(true)
    expectDoc(ed, doc(tbl(tr(th('a'), th('b')), tr(td('c'), td('d')))))
  })
})

describe('core behaviour in cells (verified, not reimplemented)', () => {
  const backspace = (ed: Ed) =>
    ed.handleIntent({ inputType: 'deleteContentBackward', data: null, range: mainRange(ed.state.selection!) })
  const del = (ed: Ed) =>
    ed.handleIntent({ inputType: 'deleteContentForward', data: null, range: mainRange(ed.state.selection!) })

  it('Backspace at the start of a cell does nothing', () => {
    const ed = setup(doc(grid()), caret([0, 0, 1, 0, 0], 0))
    const before = ed.state.doc
    backspace(ed)
    expect(ed.state.doc).toBe(before)
  })

  it('Delete at the end of a cell does nothing', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 1))
    const before = ed.state.doc
    del(ed)
    expect(ed.state.doc).toBe(before)
  })

  it('a range delete across cells empties the covered text and keeps the cells', () => {
    const ed = setup(doc(tbl(tr(td('ab'), td('cd')), tr(td('ef'), td('gh')))), sel([0, 0, 0, 0, 0], 1, [0, 1, 0, 0, 0], 1))
    backspace(ed)
    expectDoc(ed, doc(tbl(tr(td('a'), td('')), tr(td('f'), td('gh')))))
  })

  it('Backspace in an empty paragraph after a table removes it and goes to the end of the last cell', () => {
    const ed = setup(doc(grid(), p('')), caret([1, 0], 0))
    backspace(ed)
    expectDoc(ed, doc(grid()))
    expect(ed.state.selection).toEqual(caret([0, 1, 1, 0, 0], 1))
  })

  it('Enter splits the paragraph in a cell, also an empty one (cells do not lift)', () => {
    const ed = setup(doc(grid()), caret([0, 0, 0, 0, 0], 1))
    ed.handleIntent({ inputType: 'insertParagraph', data: null, range: mainRange(ed.state.selection!) })
    expectDoc(ed, doc(tbl(tr(td(p('a'), p('')), td('b')), tr(td('c'), td('d')))))
    ed.handleIntent({ inputType: 'insertParagraph', data: null, range: mainRange(ed.state.selection!) })
    expectDoc(ed, doc(tbl(tr(td(p('a'), p(''), p('')), td('b')), tr(td('c'), td('d')))))
  })

  it('isActive("table") is true inside a cell', () => {
    const ed = setup(doc(p('x'), grid()), caret([1, 0, 0, 0, 0], 0))
    expect(ed.isActive('table')).toBe(true)
    expect(ed.isActive('tableCell')).toBe(true)
  })
})
