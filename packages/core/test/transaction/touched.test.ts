import { describe, expect, it } from 'vitest'
import type { Doc, ElementNode, Node, Path } from '../../src/model/types'
import type { Operation } from '../../src/ops/types'
import { definePlugin } from '../../src/plugin/define'
import type { AnyPlugin } from '../../src/plugin/types'
import { isValidDoc } from '../../src/schema/validate'
import { createTestEditor, doc, el, sel, stripIds, txt } from '../../src/testing/index'
import { touchedElements, touchedRoot } from '../../src/transaction/touched'
import { nested } from '../fixtures'

/**
 * The touched set (`recordTouched`) decides where normalization checks content after an edit: only
 * the elements an op may have changed, and the doc when an op changed its children. Each test makes
 * one op kind leave an invalid structure and checks normalization repaired it, so a hole in the set
 * shows up as an invalid doc after dispatch.
 */

const p = (...children: (Node | string)[]): ElementNode =>
  el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))

/** An element with a fixed id (nodes inserted by an op must not collide with the editor's `n1`, `n2`…). */
const node = (id: string, type: string, ...children: Node[]): ElementNode => ({ id, type, data: {}, children })

function setup(d: Doc, plugins: readonly AnyPlugin[] = nested, at: Path = firstText(d)) {
  const ed = createTestEditor({ plugins, doc: d, selection: sel(at, 0) })
  /** Dispatches `ops` in one tr (`history`: whether it is recorded) and returns the tr. */
  const run = (ops: Operation[], history = true) => {
    const tr = ed.createTransaction()
    if (!history) tr.meta.addToHistory = false
    for (const op of ops) tr.apply(op)
    ed.dispatch(tr)
    return tr
  }
  const json = () => stripIds(ed.getJSON())
  const valid = () => isValidDoc(ed.state.doc, ed.registry)
  return { ed, run, json, valid }
}

function firstText(d: Doc): Path {
  const path: Path = []
  let nodes = d.children as Node[]
  for (;;) {
    const n = nodes[0]!
    path.push(0)
    if ('text' in n) return path
    nodes = n.children ?? []
  }
}

const get = (d: Doc, path: Path): Node => path.reduce<Node>((n, i) => (n as ElementNode).children![i]!, { children: d.children } as never)

describe('touched set: move_node', () => {
  it('out of a container: the container left empty is refilled, the node at the root is wrapped', () => {
    const { run, json, valid } = setup(doc(el('bulletList', el('listItem', p('a'))), p('x')))
    run([{ type: 'move_node', path: [0, 0], newPath: [2] }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(
      stripIds(doc(el('bulletList', el('listItem', p(''))), p('x'), el('bulletList', el('listItem', p('a'))))),
    )
  })

  it('into a container: a paragraph moved into a list is wrapped into a list item', () => {
    const { run, json, valid } = setup(doc(el('bulletList', el('listItem', p('a'))), p('x')))
    run([{ type: 'move_node', path: [1], newPath: [0, 1] }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('bulletList', el('listItem', p('a')), el('listItem', p('x'))))))
  })

  it('across parents below the root: both the old and the new parent are checked', () => {
    const { run, json, valid } = setup(
      doc(el('quote', el('bulletList', el('listItem', p('a')))), el('quote', p('b'))),
    )
    // The list item leaves its list (now empty) for the second quote (which does not take list items).
    run([{ type: 'move_node', path: [0, 0, 0], newPath: [1, 1] }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(
      stripIds(
        doc(
          el('quote', el('bulletList', el('listItem', p('')))),
          el('quote', p('b'), el('bulletList', el('listItem', p('a')))),
        ),
      ),
    )
  })

  it('a move whose new path is shifted by the removal (pre-move coordinates) checks the right parent', () => {
    const { run, json, valid } = setup(doc(el('quote', p('a')), el('quote', p('b'))))
    // `newPath` [1, 1] is in pre-move coordinates: the second quote, which stays at [1].
    run([{ type: 'move_node', path: [0, 0], newPath: [1, 1] }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', p('')), el('quote', p('b'), p('a')))))
  })
})

describe('touched set: split_node of an element', () => {
  it('at depth: the left half left empty is filled', () => {
    const { run, json, valid } = setup(doc(el('quote', el('bulletList', el('listItem', p('a'), p('b'))))))
    run([{ type: 'split_node', path: [0, 0, 0], position: 0, properties: { id: 'right', type: 'listItem', data: {} } }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(
      stripIds(doc(el('quote', el('bulletList', el('listItem', p('')), el('listItem', p('a'), p('b')))))),
    )
  })

  it('at depth, into another type: the right half is checked under its new type', () => {
    const { run, json, valid } = setup(doc(el('quote', el('quote', p('a'), p('b')))))
    // The right half is a list where a block goes (its place is valid), holding a paragraph (a list
    // holds list items): its own content is checked, and the paragraph wrapped.
    run([{ type: 'split_node', path: [0, 0], position: 1, properties: { id: 'right', type: 'bulletList', data: {} } }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', el('quote', p('a')), el('bulletList', el('listItem', p('b')))))))
  })

  it('without an id for the right half: it keeps the split node id and is still checked', () => {
    const { run, json, valid } = setup(doc(el('quote', el('bulletList', el('listItem', p('a'), p('b'))))))
    run([{ type: 'split_node', path: [0, 0], position: 0, properties: { type: 'bulletList', data: {} } }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(
      stripIds(doc(el('quote', el('bulletList', el('listItem', p(''))), el('bulletList', el('listItem', p('a'), p('b')))))),
    )
  })
})

describe('touched set: merge_node of an element', () => {
  it('at the root: a list merged into a quote has its items wrapped back into a list', () => {
    const { run, json, valid } = setup(doc(el('quote', p('a')), el('bulletList', el('listItem', p('b')))))
    run([{ type: 'merge_node', path: [1], position: 1, properties: { id: 'n4', type: 'bulletList', data: {} } }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', p('a'), el('bulletList', el('listItem', p('b')))))))
  })

  it('at depth: a quote merged into a list has its paragraph wrapped into a list item', () => {
    const { ed, run, json, valid } = setup(doc(el('quote', el('bulletList', el('listItem', p('a'))), el('quote', p('b')))))
    const quote = get(ed.state.doc as Doc, [0, 1]) as ElementNode
    run([{ type: 'merge_node', path: [0, 1], position: 1, properties: { id: quote.id, type: 'quote', data: {} } }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', el('bulletList', el('listItem', p('a')), el('listItem', p('b')))))))
  })
})

describe('touched set: insert_node / remove_node at the root', () => {
  it('a list item inserted at the root is wrapped into a list', () => {
    const { run, json, valid } = setup(doc(p('a')))
    run([{ type: 'insert_node', path: [1], node: node('li', 'listItem', node('pi', 'paragraph', txt('b'))) }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'), el('bulletList', el('listItem', p('b'))))))
  })

  it('a subtree inserted at the root is checked inside: a list item in a quote is wrapped into a list', () => {
    const { run, json, valid } = setup(doc(p('a')))
    run([{ type: 'insert_node', path: [1], node: node('q', 'quote', node('li', 'listItem', node('pb', 'paragraph', txt('b')))) }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('a'), el('quote', el('bulletList', el('listItem', p('b')))))))
  })

  it('a text inserted at the root is wrapped into the default block', () => {
    const { run, json, valid } = setup(doc(p('a')))
    run([{ type: 'insert_node', path: [0], node: txt('b') }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p('b'), p('a'))))
  })

  it('removing every root node leaves a default block (the doc is never empty)', () => {
    const { ed, run, json, valid } = setup(doc(el('quote', p('a')), p('b')))
    const kids = ed.state.doc.children as Node[]
    run([
      { type: 'remove_node', path: [1], node: kids[1]! },
      { type: 'remove_node', path: [0], node: kids[0]! },
    ])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(p(''))))
  })
})

// The selection is in the last root paragraph, which the edits outside history leave alone: an entry
// whose selection such an edit removes is dropped, not rebased.
describe('touched set: history', () => {
  it('an undo rebased over a remote edit that leaves a container empty: it is refilled', () => {
    const { ed, run, json, valid } = setup(doc(el('quote', p('a')), p('x')), nested, [1, 0])
    run([{ type: 'insert_node', path: [0, 1], node: node('pb', 'paragraph', txt('b')) }])
    const a = get(ed.state.doc as Doc, [0, 0])
    // Outside history: the paragraph the undo does not know about goes.
    run([{ type: 'remove_node', path: [0, 0], node: a }], false)
    expect(json()).toEqual(stripIds(doc(el('quote', p('b')), p('x'))))
    expect(ed.commands.undo()).toBe(true)
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', p('')), p('x'))))
  })

  it('a redo rebased over a remote edit that leaves a list empty: it is refilled', () => {
    const { ed, run, json, valid } = setup(doc(el('bulletList', el('listItem', p('a')), el('listItem', p('b'))), p('x')), nested, [1, 0])
    run([{ type: 'remove_node', path: [0, 1], node: get(ed.state.doc as Doc, [0, 1]) }])
    expect(ed.commands.undo()).toBe(true)
    run([{ type: 'remove_node', path: [0, 0], node: get(ed.state.doc as Doc, [0, 0]) }], false)
    expect(json()).toEqual(stripIds(doc(el('bulletList', el('listItem', p('b'))), p('x'))))
    expect(ed.commands.redo()).toBe(true)
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('bulletList', el('listItem', p(''))), p('x'))))
  })

  // A move never rebases (`rebaseOps`): an edit outside history next to one drops the entry. Its
  // undo and redo replay the recorded ops, the repair the move needed included.
  it('a move that empties its source container: the repair, its undo and its redo stay valid', () => {
    const { ed, run, json, valid } = setup(doc(el('quote', p('a')), el('quote', p('c')), p('x')), nested, [2, 0])
    run([{ type: 'move_node', path: [0, 0], newPath: [1, 1] }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', p('')), el('quote', p('c'), p('a')), p('x'))))
    expect(ed.commands.undo()).toBe(true)
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', p('a')), el('quote', p('c')), p('x'))))
    expect(ed.commands.redo()).toBe(true)
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', p('')), el('quote', p('c'), p('a')), p('x'))))
  })

  it('a rebased undo whose own ops leave a list empty at depth: it is refilled', () => {
    const { ed, run, json, valid } = setup(
      doc(el('quote', el('bulletList', el('listItem', p('a')))), p('x')),
      nested,
      [1, 0],
    )
    run([{ type: 'insert_node', path: [0, 0, 1], node: node('li', 'listItem', node('pb', 'paragraph', txt('b'))) }])
    run([{ type: 'remove_node', path: [0, 0, 0], node: get(ed.state.doc as Doc, [0, 0, 0]) }], false)
    expect(json()).toEqual(stripIds(doc(el('quote', el('bulletList', el('listItem', p('b')))), p('x'))))
    expect(ed.commands.undo()).toBe(true)
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', el('bulletList', el('listItem', p('')))), p('x'))))
  })
})

describe('touched set: plugin normalize hooks', () => {
  // Removes a paragraph reading `drop`: inside a quote holding only it, that leaves the quote empty.
  const dropper = definePlugin({
    name: 'dropper',
    normalize: ([n, path], tr) => {
      if ('type' in n && n.type === 'paragraph' && n.children?.length === 1 && 'text' in n.children[0]! && n.children[0].text === 'drop')
        tr.removeNode(path)
    },
  })

  it("a hook's op that leaves a container invalid is repaired by the core rules (its ops are touched too)", () => {
    const { run, json, valid } = setup(doc(el('quote', p('a')), p('x')), [...nested, dropper])
    run([{ type: 'insert_text', path: [0, 0, 0], offset: 0, text: 'x' }])
    expect(json()).toEqual(stripIds(doc(el('quote', p('xa')), p('x'))))
    run([{ type: 'remove_text', path: [0, 0, 0], offset: 0, text: 'xa' }, { type: 'insert_text', path: [0, 0, 0], offset: 0, text: 'drop' }])
    expect(valid()).toBe(true)
    expect(json()).toEqual(stripIds(doc(el('quote', p('')), p('x'))))
  })
})

describe('recordTouched', () => {
  it('records both parents of a move, in pre-move coordinates, and the root when either is the doc', () => {
    const { ed } = setup(doc(el('quote', p('a')), el('quote', el('quote', p('b')))))
    const tr = ed.createTransaction()
    tr.apply({ type: 'move_node', path: [0, 0], newPath: [1, 0, 1] })
    const ids = (paths: Path[]) => paths.map((path) => (get(ed.state.doc as Doc, path) as ElementNode).id)
    expect([...touchedElements(tr)].sort()).toEqual(ids([[0], [1], [1, 0]]).sort())
    expect(touchedRoot(tr)).toBe(false)
    const root = ed.createTransaction()
    root.apply({ type: 'move_node', path: [0, 0], newPath: [2] })
    expect(touchedRoot(root)).toBe(true)
  })
})
