// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  definePlugin,
  isElement,
  mainRange,
  type AnyPlugin,
  type DeepReadonly,
  type Doc,
  type Editor,
  type Node,
  type Path,
  type Selection,
} from '@penline/core'
import { atomEl, createTestEditor, doc, el, sel, txt } from '@penline/core/testing'
import { blockquote } from '@penline/blockquote'
import { image } from '@penline/image'
import { lists } from '@penline/list'
import { paragraph } from '@penline/paragraph'
import { tablePlugins } from '@penline/table'
import { togglePlugins } from '@penline/toggle'
import {
  blockAtCoords,
  blockHandle,
  blocksToMove,
  canMoveBlocks,
  dropTargets,
  handleBlockAt,
  HANDLE_ATTR,
  isHandleBlock,
  scrollParent,
  targetAt,
  type ActivateEvent,
  type BlockHandleOptions,
  type BlockHandleState,
  type BlockHandleStorage,
  type DropTarget,
} from '../src/index'

const p = (text: string) => el('paragraph', txt(text))
const li = (...children: Node[]) => el('listItem', ...children)
const ul = (...children: Node[]) => el('bulletList', ...children)
const quote = (...children: Node[]) => el('blockquote', ...children)
const toggle = (summary: string, ...body: Node[]) =>
  el('toggle', { open: true }, el('toggleSummary', txt(summary)), el('toggleBody', ...body))
const cell = (...children: Node[]) => el('tableCell', ...children)
const row = (...cells: Node[]) => el('tableRow', ...cells)
const table = (...rows: Node[]) => el('table', ...rows)
const img = () => atomEl('image', { src: 'https://example.com/a.png' })

const plugins = [paragraph, blockquote, image, ...lists, ...togglePlugins, ...tablePlugins, blockHandle] as const
type AnyEditor = Editor<readonly AnyPlugin[]>

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  const calls = [...errors.mock.calls]
  vi.restoreAllMocks()
  expect(calls).toEqual([])
})

function setup(content: Doc, selection?: Selection, options: Partial<BlockHandleOptions> = {}) {
  const editor = createTestEditor({
    plugins: [paragraph, blockquote, image, ...lists, ...togglePlugins, ...tablePlugins, blockHandle.configure(options)] as const,
    doc: content,
    selection,
  })
  return editor
}

/** A compact view of a doc: a textblock is its text, a container `type[children]`, an atom its type. */
function shape(nodes: readonly DeepReadonly<Node>[]): string {
  return nodes
    .map((n) => {
      if (!isElement(n)) return n.text
      const kids = n.children ?? []
      if (kids.length > 0 && kids.every((k) => !isElement(k))) return kids.map((k) => (isElement(k) ? '' : k.text)).join('')
      if (kids.length === 0) return n.type
      return `${n.type}[${shape(kids)}]`
    })
    .join(',')
}
const shapeOf = (editor: { state: { doc: DeepReadonly<Doc> } }) => shape(editor.state.doc.children as DeepReadonly<Node>[])
const idAt = (editor: { state: { doc: DeepReadonly<Doc> } }, path: Path): string => {
  let node: DeepReadonly<Node> = editor.state.doc as unknown as DeepReadonly<Node>
  for (const i of path) node = (node as unknown as { children: DeepReadonly<Node>[] }).children[i]!
  return (node as { id: string }).id
}
const storageOf = (editor: unknown) => (editor as { storage: { blockHandle: BlockHandleStorage } }).storage.blockHandle
const stateOf = (editor: unknown): BlockHandleState => storageOf(editor).getState()
const t = (parent: Path, index: number): DropTarget => ({ parent, index })

describe('isHandleBlock / handleBlockAt', () => {
  it('gives every block a handle but cells, rows, fixed slots and titles', () => {
    const e = setup(
      doc(
        p('A'),
        ul(li(p('a'), p('a2'), ul(li(p('b'))))),
        toggle('S', p('in body')),
        table(row(cell(p('c')))),
        quote(p('q')),
        img(),
      ),
    )
    const yes = (path: Path) => isHandleBlock(e as unknown as AnyEditor, e.state.doc, path)
    expect(yes([0])).toBe(true)
    expect(yes([1])).toBe(true) // list
    expect(yes([1, 0])).toBe(true) // list item
    expect(yes([1, 0, 0])).toBe(false) // its title paragraph
    expect(yes([1, 0, 1])).toBe(true) // a second paragraph of the item
    expect(yes([1, 0, 2])).toBe(true) // nested list
    expect(yes([2])).toBe(true) // toggle
    expect(yes([2, 0])).toBe(false) // summary
    expect(yes([2, 1])).toBe(false) // body
    expect(yes([2, 1, 0])).toBe(true) // body paragraph
    expect(yes([3])).toBe(true) // table
    expect(yes([3, 0])).toBe(false) // row
    expect(yes([3, 0, 0])).toBe(false) // cell
    expect(yes([3, 0, 0, 0])).toBe(true) // cell paragraph
    expect(yes([4, 0])).toBe(true) // quote paragraph
    expect(yes([5])).toBe(true) // image
    expect(yes([0, 0])).toBe(false) // a text
  })

  it('maps a position to its nearest handle block (a title to its parent)', () => {
    const e = setup(doc(p('A'), ul(li(p('a'))), toggle('S', p('x')), table(row(cell(p('c'))))))
    const at = (path: Path) => handleBlockAt(e as unknown as AnyEditor, e.state.doc, path)?.path
    expect(at([0, 0])).toEqual([0])
    expect(at([1, 0, 0, 0])).toEqual([1, 0])
    expect(at([2, 0, 0])).toEqual([2])
    expect(at([2, 1, 0, 0])).toEqual([2, 1, 0])
    expect(at([3, 0, 0, 0, 0])).toEqual([3, 0, 0, 0])
    expect(handleBlockAt(e as unknown as AnyEditor, e.state.doc, [1, 0, 0, 0])?.id).toBe(idAt(e, [1, 0]))
  })

  it('takes a custom filter', () => {
    const e = setup(doc(p('A'), quote(p('q'))), undefined, { filter: (node) => node.type !== 'blockquote' })
    expect(isHandleBlock(e as unknown as AnyEditor, e.state.doc, [1])).toBe(false)
    expect(handleBlockAt(e as unknown as AnyEditor, e.state.doc, [1, 0, 0])?.path).toEqual([1, 0])
  })
})

describe('dropTargets', () => {
  const targets = (e: unknown, dragged: Path[]) => dropTargets(e as AnyEditor, dragged)

  it('flat: every other slot, in doc order (no-ops left out)', () => {
    const e = setup(doc(p('A'), p('B'), p('C')))
    expect(targets(e, [[0]])).toEqual([t([], 2), t([], 3)])
    expect(targets(e, [[1]])).toEqual([t([], 0), t([], 3)])
    expect(targets(e, [[0], [1]])).toEqual([t([], 3)])
  })

  it('a paragraph goes into a list item (after its title), never between items', () => {
    const e = setup(doc(p('P'), ul(li(p('a')), li(p('b')))))
    expect(targets(e, [[0]])).toEqual([t([1, 0], 1), t([1, 1], 1), t([], 2)])
  })

  it('a list item goes to other item slots, never to the doc', () => {
    const e = setup(doc(p('P'), ul(li(p('a')), li(p('b'))), p('Q')))
    expect(targets(e, [[1, 0]])).toEqual([t([1], 2)])
  })

  it('out of a nested list: the emptied nested list goes with it', () => {
    const e = setup(doc(ul(li(p('a'), ul(li(p('b')))))))
    expect(targets(e, [[0, 0, 1, 0]])).toEqual([t([0], 0), t([0], 1)])
  })

  it('quote: in and out; a quote it empties goes', () => {
    const e = setup(doc(quote(p('B')), p('C')))
    expect(targets(e, [[1]])).toEqual([t([], 0), t([0], 0), t([0], 1)])
    expect(targets(e, [[0, 0]])).toEqual([t([], 0), t([], 1), t([], 2)])
  })

  it('toggle: into the body only; the body is never emptied', () => {
    const e = setup(doc(p('P'), toggle('S', p('x'))))
    expect(targets(e, [[0]])).toEqual([t([1, 1], 0), t([1, 1], 1), t([], 2)])
    expect(targets(e, [[1, 1, 0]])).toEqual([])
  })

  it('table: only into a cell’s block content; a cell is never emptied', () => {
    const e = setup(doc(p('P'), table(row(cell(p('c1')), cell(p('c2'), p('c3'))))))
    expect(targets(e, [[0]])).toEqual([t([1, 0, 0], 0), t([1, 0, 0], 1), t([1, 0, 1], 0), t([1, 0, 1], 1), t([1, 0, 1], 2), t([], 2)])
    // c1 is its cell’s only block: moving it anywhere would empty the cell.
    expect(targets(e, [[1, 0, 0, 0]])).toEqual([])
    expect(targets(e, [[1, 0, 1, 1]])).toEqual([t([], 0), t([], 1), t([1, 0, 0], 0), t([1, 0, 0], 1), t([1, 0, 1], 0), t([], 2)])
  })

  it('never into a moved block', () => {
    const e = setup(doc(quote(p('a'), p('b')), p('C')))
    expect(targets(e, [[0]]).every((x) => x.parent.length === 0)).toBe(true)
  })
})

describe('moveBlock', () => {
  it('moves a block with move_node ops, keeps its id, one undo step', () => {
    const e = setup(doc(p('A'), p('B'), p('C')), sel([1, 0], 1))
    const id = idAt(e, [0])
    const before = e.state.doc
    let ops: string[] = []
    e.on('transaction', ({ tr }) => (ops = tr.ops.map((o) => o.type)))
    expect(e.commands.moveBlock([0], t([], 3))).toBe(true)
    expect(shapeOf(e)).toBe('B,C,A')
    expect(ops.filter((o) => o !== 'set_selection')).toEqual(['move_node'])
    expect(idAt(e, [2])).toBe(id)
    // The caret was not in A: it goes to A's start.
    expect(mainRange(e.state.selection!).anchor).toEqual({ path: [2, 0], offset: 0 })
    expect(e.commands.undo()).toBe(true)
    expect(e.state.doc).toEqual(before)
    expect(e.state.selection).toEqual(sel([1, 0], 1))
    expect(e.commands.redo()).toBe(true)
    expect(shapeOf(e)).toBe('B,C,A')
  })

  it('a caret inside the moved block follows it', () => {
    const e = setup(doc(p('A'), p('B'), p('C')), sel([2, 0], 1))
    expect(e.commands.moveBlock([2], t([], 0))).toBe(true)
    expect(shapeOf(e)).toBe('C,A,B')
    expect(e.state.selection).toEqual(sel([0, 0], 1))
  })

  it('moves a run of siblings, in order, both ways', () => {
    const e = setup(doc(p('A'), p('B'), p('C'), p('D')))
    expect(e.commands.moveBlock([[0], [1]], t([], 4))).toBe(true)
    expect(shapeOf(e)).toBe('C,D,A,B')
    expect(e.commands.moveBlock([[2], [3]], t([], 1))).toBe(true)
    expect(shapeOf(e)).toBe('C,A,B,D')
  })

  it('refuses invalid moves with no ops (and no history)', () => {
    const e = setup(doc(p('P'), ul(li(p('a'))), quote(p('q'), p('r'))))
    const before = e.state
    const spy = vi.fn()
    e.on('transaction', spy)
    expect(e.commands.moveBlock([0], t([1], 0))).toBe(false) // a paragraph in a list
    expect(e.commands.moveBlock([2], t([2], 1))).toBe(false) // into itself
    expect(e.commands.moveBlock([[0], [2]], t([], 3))).toBe(false) // not a run
    expect(e.commands.moveBlock([0], t([], 1))).toBe(false) // a no-op
    expect(e.commands.moveBlock([1, 0, 0], t([], 0))).toBe(false) // a list item's title out (item invalid)
    expect(e.commands.moveBlock([9], t([], 0))).toBe(false) // no such block
    expect(e.commands.moveBlock([0], t([7], 0))).toBe(false) // no such parent
    expect(spy).not.toHaveBeenCalled()
    expect(e.state).toBe(before)
    expect(e.can().undo()).toBe(false)
  })

  it('removes the nested list it empties, in the same undo step', () => {
    const e = setup(doc(ul(li(p('a'), ul(li(p('b')))))), sel([0, 0, 0, 0], 0))
    const id = idAt(e, [0, 0, 1, 0])
    const before = e.state.doc
    let ops: string[] = []
    e.on('transaction', ({ tr }) => (ops = tr.ops.map((o) => o.type).filter((o) => o !== 'set_selection')))
    expect(e.commands.moveBlock([0, 0, 1, 0], t([0], 1))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[a],listItem[b]]')
    expect(ops).toEqual(['move_node', 'remove_node'])
    expect(idAt(e, [0, 1])).toBe(id)
    e.commands.undo()
    expect(e.state.doc).toEqual(before)
  })

  it('into a list item and back out', () => {
    const e = setup(doc(p('P'), ul(li(p('a')))))
    expect(e.commands.moveBlock([0], t([1, 0], 1))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[a,P]]')
    expect(e.commands.moveBlock([0, 0, 1], t([], 1))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[a]],P')
  })

  it('inside a table cell', () => {
    const e = setup(doc(table(row(cell(p('c1'), p('c2')), cell(p('d'))))))
    expect(e.commands.moveBlock([0, 0, 0, 1], t([0, 0, 1], 0))).toBe(true)
    expect(shapeOf(e)).toBe('table[tableRow[tableCell[c1],tableCell[c2,d]]]')
  })

  it('works in a chain and in can()', () => {
    const e = setup(doc(p('A'), p('B'), p('C')))
    expect(e.can().moveBlock([0], t([], 3))).toBe(true)
    expect(shapeOf(e)).toBe('A,B,C')
    expect(e.chain().moveBlock([0], t([], 3)).moveBlock([0], t([], 3)).run()).toBe(true)
    expect(shapeOf(e)).toBe('C,A,B')
    e.commands.undo()
    expect(shapeOf(e)).toBe('A,B,C')
  })

  it('canMoveBlocks agrees with dropTargets', () => {
    const e = setup(doc(p('P'), ul(li(p('a')))))
    expect(canMoveBlocks(e as unknown as AnyEditor, e.state.doc, [[0]], t([1, 0], 1))).toBe(true)
    expect(canMoveBlocks(e as unknown as AnyEditor, e.state.doc, [[0]], t([1], 0))).toBe(false)
  })
})

describe('moveBlockUp / moveBlockDown', () => {
  it('flat: swaps with the neighbour; false at the edges', () => {
    const e = setup(doc(p('A'), p('B'), p('C')), sel([1, 0], 1))
    expect(e.commands.moveBlockUp()).toBe(true)
    expect(shapeOf(e)).toBe('B,A,C')
    expect(e.state.selection).toEqual(sel([0, 0], 1))
    const before = e.state
    expect(e.commands.moveBlockUp()).toBe(false)
    expect(e.state).toBe(before)
    expect(e.commands.moveBlockDown()).toBe(true)
    expect(e.commands.moveBlockDown()).toBe(true)
    expect(shapeOf(e)).toBe('A,C,B')
    expect(e.commands.moveBlockDown()).toBe(false)
  })

  it('moves a range’s blocks together', () => {
    const e = setup(doc(p('A'), p('B'), p('C'), p('D')), sel([1, 0], 0, [2, 0], 1))
    expect(e.commands.moveBlockDown()).toBe(true)
    expect(shapeOf(e)).toBe('A,D,B,C')
    expect(e.commands.moveBlockUp()).toBe(true)
    expect(e.commands.moveBlockUp()).toBe(true)
    expect(shapeOf(e)).toBe('B,C,A,D')
  })

  it('list items move among items, then out of a nested list', () => {
    const e = setup(doc(ul(li(p('a'), ul(li(p('b')), li(p('c')))))), sel([0, 0, 1, 1, 0, 0], 0))
    expect(e.commands.moveBlockUp()).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[a,bulletList[listItem[c],listItem[b]]]]')
    expect(e.commands.moveBlockUp()).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[c],listItem[a,bulletList[listItem[b]]]]')
    expect(e.commands.moveBlockUp()).toBe(false)
  })

  it('a block steps out of its container at its ends, and never into one', () => {
    const e = setup(doc(p('A'), quote(p('B'), p('C')), p('D')), sel([1, 0, 0], 0))
    expect(e.commands.moveBlockUp()).toBe(true)
    expect(shapeOf(e)).toBe('A,B,blockquote[C],D')
    // D goes up past the quote, not into it.
    const e2 = setup(doc(p('A'), quote(p('B'), p('C')), p('D')), sel([2, 0], 0))
    expect(e2.commands.moveBlockUp()).toBe(true)
    expect(shapeOf(e2)).toBe('A,D,blockquote[B,C]')
    const e3 = setup(doc(quote(p('B'), p('C')), p('D')), sel([0, 1, 0], 0))
    expect(e3.commands.moveBlockDown()).toBe(true)
    expect(shapeOf(e3)).toBe('blockquote[B],C,D')
  })

  it('Mod-Shift-ArrowUp / Down are bound unless keyboard: false', () => {
    const e = setup(doc(p('A'), p('B')), sel([1, 0], 0))
    expect(e.runKeymap('Mod-Shift-ArrowUp')).toBe(true)
    expect(shapeOf(e)).toBe('B,A')
    expect(e.runKeymap('Mod-Shift-ArrowDown')).toBe(true)
    expect(shapeOf(e)).toBe('A,B')
    const off = setup(doc(p('A'), p('B')), sel([1, 0], 0), { keyboard: false })
    expect(off.runKeymap('Mod-Shift-ArrowUp')).toBe(false)
  })
})

describe('blocksToMove', () => {
  it('the selected run when the grabbed block is in it, else the grabbed block', () => {
    const e = setup(doc(p('A'), p('B'), p('C')), sel([0, 0], 0, [1, 0], 1))
    const ed = e as unknown as AnyEditor
    expect(blocksToMove(ed, { id: idAt(e, [1]), path: [1] })).toEqual([[0], [1]])
    expect(blocksToMove(ed, { id: idAt(e, [2]), path: [2] })).toEqual([[2]])
  })
})

describe('activation', () => {
  it('fires the listeners with the block; unsubscribing falls back to selecting it', () => {
    const e = setup(doc(p('Alpha'), p('B')), sel([1, 0], 0))
    const events: ActivateEvent[] = []
    const off = storageOf(e).onActivate((ev) => events.push(ev))
    const block = { id: idAt(e, [0]), path: [0] }
    storageOf(e).activate(block, { source: 'keyboard' })
    expect(events).toHaveLength(1)
    expect(events[0]!.block).toEqual(block)
    expect(events[0]!.source).toBe('keyboard')
    expect(events[0]!.anchor).toBeNull()
    expect(events[0]!.editor).toBe(e)
    expect(e.state.selection).toEqual(sel([1, 0], 0))
    off()
    storageOf(e).activate(block)
    expect(events).toHaveLength(1)
    expect(e.state.selection).toEqual(sel([0, 0], 0, [0, 0], 5))
  })

  it('default select: a node selection for an atom, a text range over a container', () => {
    const e = setup(doc(p('A'), img(), ul(li(p('ab'), p('cd')))))
    storageOf(e).activate({ id: idAt(e, [1]), path: [1] })
    expect(mainRange(e.state.selection!).node).toEqual([1])
    storageOf(e).activate({ id: idAt(e, [2, 0]), path: [2, 0] })
    expect(e.state.selection).toEqual(sel([2, 0, 0, 0], 0, [2, 0, 1, 0], 2))
  })

  it('a plugin can register in onMount (the block-menu extension point)', () => {
    const opened: string[] = []
    const fakeMenu = definePlugin({
      name: 'fakeMenu',
      onMount: (ctx) =>
        (ctx.editor.storage as unknown as { blockHandle: BlockHandleStorage }).blockHandle.onActivate(({ block, editor, source }) => {
          opened.push(`${block.id}:${source}`)
          ;(editor as unknown as Editor<readonly [typeof blockHandle]>).commands.moveBlock(block.path, { parent: [], index: 2 })
        }),
    })
    const e = createTestEditor({ plugins: [...plugins, fakeMenu] as const, doc: doc(p('A'), p('B')) })
    const host = document.createElement('div')
    document.body.append(host)
    e.mount(host)
    const id = idAt(e, [0])
    storageOf(e).activate({ id, path: [0] }, { source: 'pointer' })
    expect(opened).toEqual([`${id}:pointer`])
    expect(shapeOf(e)).toBe('B,A')
    e.unmount()
    storageOf(e).activate({ id, path: [1] })
    expect(opened).toHaveLength(1)
  })
})

describe('hover state', () => {
  it('setHover sets it; typing hides it; a caret move shows the caret’s block; edits map it', () => {
    const e = setup(doc(p('A'), p('B'), p('C')), sel([0, 0], 0))
    const ed = e as unknown as AnyEditor
    storageOf(e).setHover({ id: idAt(e, [1]), path: [1] })
    expect(stateOf(ed).hover).toEqual({ id: idAt(e, [1]), path: [1] })
    expect(stateOf(ed).via).toBe('pointer')
    // A command inserting a block before it maps its path.
    const tr = e.createTransaction()
    tr.insertNode([0], { id: 'x', type: 'paragraph', data: {}, children: [{ text: 'X', marks: [] }] })
    e.dispatch(tr)
    expect(stateOf(ed).hover).toEqual({ id: idAt(e, [2]), path: [2] })
    // Typing hides it.
    const typing = e.createTransaction()
    typing.meta.origin = 'input'
    typing.insertText('z')
    e.dispatch(typing)
    expect(stateOf(ed).hover).toBeNull()
    expect(stateOf(ed).via).toBe('hidden')
    // A selection-only change shows the caret's block.
    const move = e.createTransaction()
    move.meta.origin = 'selection'
    move.setSelection(sel([3, 0], 0))
    e.dispatch(move)
    expect(stateOf(ed).hover).toEqual({ id: idAt(e, [3]), path: [3] })
    expect(stateOf(ed).via).toBe('caret')
    storageOf(e).setHover(null)
    expect(stateOf(ed).hover).toBeNull()
  })

  it('hover changes dispatch no transaction (the state is in storage) and notify subscribers', () => {
    const e = setup(doc(p('A'), p('B')))
    const trs = vi.fn()
    const changes = vi.fn()
    e.on('transaction', trs)
    storageOf(e).subscribe(changes)
    const before = storageOf(e).getState()
    storageOf(e).setHover({ id: idAt(e, [1]), path: [1] })
    storageOf(e).setHover({ id: idAt(e, [1]), path: [1] })
    expect(trs).not.toHaveBeenCalled()
    expect(changes).toHaveBeenCalledTimes(1)
    expect(storageOf(e).getState()).not.toBe(before)
    expect(e.can().undo()).toBe(false)
  })
})

// --- geometry (mocked rects) ---

type Box = { left: number; top: number; width: number; height: number }
function rect(b: Box): DOMRect {
  return { x: b.left, y: b.top, left: b.left, top: b.top, width: b.width, height: b.height, right: b.left + b.width, bottom: b.top + b.height, toJSON: () => ({}) } as DOMRect
}
function mounted(content: Doc, selection?: Selection, options: Partial<BlockHandleOptions> = {}) {
  const e = setup(content, selection, options)
  const host = document.createElement('div')
  document.body.append(host)
  e.mount(host)
  const boxes = (map: [Path, Box][], root: Box) => {
    host.getBoundingClientRect = () => rect(root)
    for (const [path, b] of map) {
      const dom = e.view!.renderer.elementAt(path)!
      dom.getBoundingClientRect = () => rect(b)
    }
  }
  return { e, host, boxes, ed: e as unknown as AnyEditor }
}

describe('targetAt / blockAtCoords', () => {
  const flat = (m: ReturnType<typeof mounted>) =>
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 20 }],
        [[1], { left: 0, top: 30, width: 200, height: 20 }],
        [[2], { left: 0, top: 60, width: 200, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 80 },
    )

  it('picks the nearest valid line by y', () => {
    const m = mounted(doc(p('A'), p('B'), p('C')))
    flat(m)
    expect(targetAt(m.e.view!, 10, 52, [[0]])).toEqual({ target: t([], 2), line: { left: 0, top: 55, width: 200 } })
    expect(targetAt(m.e.view!, 10, 79, [[0]])).toEqual({ target: t([], 3), line: { left: 0, top: 80, width: 200 } })
    // Only valid targets count: above B is a no-op for A, so the nearest valid one wins.
    expect(targetAt(m.e.view!, 10, 22, [[0]])?.target).toEqual(t([], 2))
    expect(targetAt(m.e.view!, 10, 22, [[2]])).toEqual({ target: t([], 1), line: { left: 0, top: 25, width: 200 } })
  })

  it('depth by x: lines at one boundary are told apart by the grabbed block’s moved left edge', () => {
    const m = mounted(doc(p('P'), ul(li(p('a')))))
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 20 }],
        [[1], { left: 0, top: 30, width: 200, height: 20 }],
        [[1, 0], { left: 40, top: 30, width: 160, height: 20 }],
        [[1, 0, 0], { left: 40, top: 30, width: 160, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 50 },
    )
    // After the list (left 0) vs after the item's title (left 40), both at y 50.
    expect(targetAt(m.e.view!, 5, 49, [[0]], { grabOffsetX: -5 })?.target).toEqual(t([], 2))
    expect(targetAt(m.e.view!, 45, 49, [[0]], { grabOffsetX: -5 })?.target).toEqual(t([1, 0], 1))
  })

  it('blockAtCoords finds the innermost handle block by y (x only between cells), a title giving its item', () => {
    const m = mounted(doc(p('A'), ul(li(p('a')))))
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 20 }],
        [[1], { left: 0, top: 30, width: 200, height: 20 }],
        [[1, 0], { left: 40, top: 30, width: 160, height: 20 }],
        [[1, 0, 0], { left: 40, top: 30, width: 160, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 50 },
    )
    expect(blockAtCoords(m.e.view!, -20, 10)?.path).toEqual([0])
    expect(blockAtCoords(m.e.view!, 100, 40)?.path).toEqual([1, 0])
    expect(blockAtCoords(m.e.view!, 100, 25)).toBeNull()
  })
})

describe('drag controller', () => {
  const pointer = (type: string, x: number, y: number) =>
    document.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }))
  const setupFlat = (options: Partial<BlockHandleOptions> = {}) => {
    const m = mounted(doc(p('A'), p('B'), p('C')), sel([1, 0], 0), options)
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 20 }],
        [[1], { left: 0, top: 30, width: 200, height: 20 }],
        [[2], { left: 0, top: 60, width: 200, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 80 },
    )
    return m
  }

  it('drags past the threshold, shows the target, drops with one undo step', () => {
    const m = setupFlat()
    const block = { id: idAt(m.e, [0]), path: [0] }
    storageOf(m.e).beginPointer(block, { clientX: -10, clientY: 10 })
    pointer('pointermove', -9, 11)
    expect(stateOf(m.ed).dragging).toBeNull()
    pointer('pointermove', -10, 70)
    expect(stateOf(m.ed).dragging).toEqual({ blocks: [block], target: t([], 3) })
    pointer('pointerup', -10, 70)
    expect(stateOf(m.ed).dragging).toBeNull()
    expect(shapeOf(m.e)).toBe('B,C,A')
    m.e.commands.undo()
    expect(shapeOf(m.e)).toBe('A,B,C')
  })

  it('Escape cancels with no ops', () => {
    const m = setupFlat()
    const before = m.e.state.doc
    storageOf(m.e).beginPointer({ id: idAt(m.e, [0]), path: [0] }, { clientX: -10, clientY: 10 })
    pointer('pointermove', -10, 70)
    expect(stateOf(m.ed).dragging).not.toBeNull()
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(esc)
    expect(esc.defaultPrevented).toBe(true)
    expect(stateOf(m.ed).dragging).toBeNull()
    pointer('pointerup', -10, 70)
    expect(m.e.state.doc).toBe(before)
  })

  it('a press without a drag activates the block (pointer)', () => {
    const m = setupFlat()
    const events: ActivateEvent[] = []
    storageOf(m.e).onActivate((ev) => events.push(ev))
    const anchor = rect({ left: -20, top: 0, width: 16, height: 16 })
    storageOf(m.e).beginPointer({ id: idAt(m.e, [0]), path: [0] }, { clientX: -10, clientY: 10 }, { anchor: () => anchor })
    pointer('pointerup', -10, 10)
    expect(events.map((x) => [x.source, x.anchor])).toEqual([['pointer', anchor]])
  })

  it('a drop with no valid target changes nothing', () => {
    const m = setupFlat()
    const before = m.e.state.doc
    storageOf(m.e).beginPointer({ id: idAt(m.e, [0]), path: [0] }, { clientX: -10, clientY: 10 })
    pointer('pointermove', -10, 70)
    expect(stateOf(m.ed).dragging?.target).toEqual(t([], 3))
    // Far outside the root: no target.
    pointer('pointermove', -500, -500)
    expect(stateOf(m.ed).dragging?.target).toBeNull()
    pointer('pointerup', -500, -500)
    expect(m.e.state.doc).toBe(before)
    expect(stateOf(m.ed).dragging).toBeNull()
  })

  it('hover follows the pointer over the root (and its left margin)', () => {
    const m = setupFlat()
    pointer('pointermove', -30, 35)
    expect(stateOf(m.ed).hover?.path).toEqual([1])
    pointer('pointermove', 500, 35)
    expect(stateOf(m.ed).hover).toBeNull()
  })
})

describe('review fixes', () => {
  it('never moves cells, rows or children of an unknown element; unknown blocks themselves may move', () => {
    const e = setup(doc(table(row(cell(p('a')), cell(p('b'))), row(cell(p('c')), cell(p('d')))), p('P')))
    expect(e.commands.moveBlock([0, 0, 0], t([0, 0], 2))).toBe(false)
    expect(e.commands.moveBlock([0, 0], t([0], 2))).toBe(false)
    const u = setup(doc(el('mystery', p('inner')), p('P')))
    const before = u.state.doc
    expect(u.commands.moveBlock([0, 0], t([], 2))).toBe(false)
    expect(u.state.doc).toBe(before)
    expect(u.commands.moveBlock([0], t([], 2))).toBe(true)
    expect((u.state.doc.children[1] as { type: string }).type).toBe('mystery')
  })

  it('keeps every mapped range when the main range is inside the moved block', () => {
    const two = {
      ranges: [
        { anchor: { path: [0, 0], offset: 1 }, focus: { path: [0, 0], offset: 1 } },
        { anchor: { path: [2, 0], offset: 1 }, focus: { path: [2, 0], offset: 1 } },
      ],
      main: 0,
    }
    const e = setup(doc(p('A'), p('B'), p('C')), two)
    expect(e.commands.moveBlock([0], t([], 3))).toBe(true)
    const s = e.state.selection!
    expect(s.ranges.map((r) => r.anchor)).toEqual([
      { path: [1, 0], offset: 1 },
      { path: [2, 0], offset: 1 },
    ])
    expect(mainRange(s).anchor).toEqual({ path: [2, 0], offset: 1 })
    // Main range outside: a caret at the moved block.
    const f = setup(doc(p('A'), p('B'), p('C')), { ...two, main: 1 })
    f.commands.moveBlock([0], t([], 2))
    expect(f.state.selection).toEqual(sel([1, 0], 0))
  })

  it('keyboard moves stay inside a table cell', () => {
    const e = setup(doc(table(row(cell(p('a'), p('b'))))), sel([0, 0, 0, 1, 0], 0))
    expect(e.commands.moveBlockUp()).toBe(true)
    expect(shapeOf(e)).toBe('table[tableRow[tableCell[b,a]]]')
    const before = e.state
    expect(e.commands.moveBlockUp()).toBe(false)
    expect(e.state).toBe(before)
    expect(e.commands.moveBlockDown()).toBe(true)
    expect(e.commands.moveBlockDown()).toBe(false)
  })

  it('moveBlockUp / Down take an explicit block', () => {
    const e = setup(doc(p('A'), p('B'), p('C')), sel([0, 0], 0))
    expect(e.commands.moveBlockUp([2])).toBe(true)
    expect(shapeOf(e)).toBe('A,C,B')
  })

  it('focusHandle shows the caret block and asks the views to focus it (Alt-F10)', () => {
    const e = setup(doc(p('A'), p('B')), sel([1, 0], 0))
    expect(storageOf(e).focusHandle()).toBe(false)
    // A listener that could not focus a handle: not honoured, the key is left to the browser.
    const unable = storageOf(e).onFocusRequest(() => false)
    expect(storageOf(e).focusHandle()).toBe(false)
    unable()
    const asked = vi.fn(() => true)
    storageOf(e).onFocusRequest(asked)
    expect(e.runKeymap('Alt-F10')).toBe(true)
    expect(asked).toHaveBeenCalledTimes(1)
    expect(stateOf(e)).toMatchObject({ hover: { id: idAt(e, [1]), path: [1] }, via: 'caret' })
    const off = setup(doc(p('A')), sel([0, 0], 0), { focusKey: false })
    storageOf(off).onFocusRequest(asked)
    expect(off.runKeymap('Alt-F10')).toBe(false)
  })

  it('focusHandle(block) shows and focuses the handle of that block instead (a menu closing by keyboard)', () => {
    const e = setup(doc(p('A'), p('B')), sel([0, 0], 0))
    const asked = vi.fn(() => true)
    storageOf(e).onFocusRequest(asked)
    // Found by id when the path is stale.
    expect(storageOf(e).focusHandle({ id: idAt(e, [1]), path: [0] })).toBe(true)
    expect(asked).toHaveBeenCalledTimes(1)
    expect(stateOf(e)).toMatchObject({ hover: { id: idAt(e, [1]), path: [1] }, via: 'caret' })
    expect(storageOf(e).focusHandle({ id: 'gone', path: [5] })).toBe(false)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('keyboard moves are announced (the handle arrows and the shortcuts)', () => {
    const e = setup(doc(p('A'), quote(p('B'))), sel([0, 0], 0))
    const moves: unknown[] = []
    storageOf(e).onKeyboardMove((m) => moves.push(m))
    expect(storageOf(e).moveHandleBlock({ id: idAt(e, [1]), path: [1] }, 'up')).toBe(true)
    expect(moves).toEqual([{ blocks: [{ id: idAt(e, [0]), path: [0] }], types: ['blockquote'], dir: 'up' }])
    expect(storageOf(e).moveHandleBlock({ id: idAt(e, [0]), path: [0] }, 'up')).toBe(false)
    expect(e.runKeymap('Mod-Shift-ArrowUp')).toBe(true)
    expect(moves[1]).toEqual({ blocks: [{ id: idAt(e, [0]), path: [0] }], types: ['paragraph'], dir: 'up' })
  })

  it('a throwing activation listener is reported and the others still run', () => {
    const e = setup(doc(p('A')))
    const second = vi.fn()
    storageOf(e).onActivate(() => {
      throw new Error('boom')
    })
    storageOf(e).onActivate(second)
    expect(stateOf(e).popup).toBe(true)
    storageOf(e).activate({ id: idAt(e, [0]), path: [0] })
    expect(second).toHaveBeenCalledTimes(1)
    expect(errors).toHaveBeenCalledTimes(1)
    errors.mockClear()
  })

  it('dropTargets stays fast on long docs (perf guard)', () => {
    const items = Array.from({ length: 6000 }, (_, i) => li(p(`item ${i}`)))
    const e = setup(doc(p('P'), ul(...items)))
    const t0 = performance.now()
    const forItem = dropTargets(e as unknown as AnyEditor, [[1, 10]])
    const forPara = dropTargets(e as unknown as AnyEditor, [[0]])
    const elapsed = performance.now() - t0
    expect(forItem.length).toBe(6000 - 1)
    expect(forPara.length).toBe(6000 + 1)
    expect(elapsed).toBeLessThan(2000)
    const flat = setup(doc(...Array.from({ length: 6000 }, (_, i) => p(`p${i}`))))
    const t1 = performance.now()
    expect(dropTargets(flat as unknown as AnyEditor, [[3000]]).length).toBe(5999)
    expect(performance.now() - t1).toBeLessThan(1000)
  })
})

describe('review fixes (mounted)', () => {
  const pointerAt = (target: EventTarget, type: string, x: number, y: number, extra: object = {}) =>
    target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, ...extra }))

  it('the gutter gives a table or a list; inside, cells and nested items resolve', () => {
    const m = mounted(doc(table(row(cell(p('c1')), cell(p('c2')))), ul(li(p('a'), ul(li(p('b')))))))
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 40 }],
        [[0, 0], { left: 0, top: 0, width: 200, height: 40 }],
        [[0, 0, 0], { left: 0, top: 0, width: 100, height: 40 }],
        [[0, 0, 1], { left: 100, top: 0, width: 100, height: 40 }],
        [[0, 0, 0, 0], { left: 8, top: 8, width: 84, height: 24 }],
        [[0, 0, 1, 0], { left: 108, top: 8, width: 84, height: 24 }],
        [[1], { left: 0, top: 50, width: 200, height: 40 }],
        [[1, 0], { left: 40, top: 50, width: 160, height: 40 }],
        [[1, 0, 0], { left: 40, top: 50, width: 160, height: 20 }],
        [[1, 0, 1], { left: 40, top: 70, width: 160, height: 20 }],
        [[1, 0, 1, 0], { left: 80, top: 70, width: 120, height: 20 }],
        [[1, 0, 1, 0, 0], { left: 80, top: 70, width: 120, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 90 },
    )
    const at = (x: number, y: number) => blockAtCoords(m.e.view!, x, y)?.path
    expect(at(-20, 20)).toEqual([0])
    expect(at(50, 20)).toEqual([0, 0, 0, 0])
    expect(at(150, 20)).toEqual([0, 0, 1, 0])
    expect(at(104, 20)).toEqual([0, 0, 1, 0])
    expect(at(-20, 80)).toEqual([1])
    expect(at(100, 80)).toEqual([1, 0, 1, 0])
    expect(at(20, 80)).toEqual([1, 0])
  })

  it('the pointer on a handle keeps its block (a handle may sit over another block)', () => {
    const m = mounted(doc(p('A'), p('B'), p('C')))
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 20 }],
        [[1], { left: 0, top: 30, width: 200, height: 20 }],
        [[2], { left: 0, top: 60, width: 200, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 80 },
    )
    pointerAt(document, 'pointermove', 10, 35)
    expect(stateOf(m.e).hover?.path).toEqual([1])
    const handleEl = document.createElement('button')
    handleEl.setAttribute(HANDLE_ATTR, '')
    document.body.append(handleEl)
    pointerAt(handleEl, 'pointermove', 10, 5)
    expect(stateOf(m.e).hover?.path).toEqual([1])
  })

  it('keydown in the root hides the handle, except modifiers and the plugin’s own keys; compositionstart too', () => {
    const m = mounted(doc(p('A'), p('B')), sel([1, 0], 0))
    const root = m.e.view!.root
    const key = (init: KeyboardEventInit) => root.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    storageOf(m.e).setHover({ id: idAt(m.e, [0]), path: [0] })
    key({ key: 'Shift', shiftKey: true })
    expect(stateOf(m.e).via).toBe('pointer')
    key({ key: 'Enter' })
    expect(stateOf(m.e)).toMatchObject({ hover: null, via: 'hidden' })
    storageOf(m.e).setHover({ id: idAt(m.e, [1]), path: [1] })
    key({ key: 'ArrowUp', ctrlKey: true, shiftKey: true })
    expect(shapeOf(m.e)).toBe('B,A')
    expect(stateOf(m.e)).toMatchObject({ hover: { path: [0] }, via: 'pointer' })
    root.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    expect(stateOf(m.e)).toMatchObject({ hover: null, via: 'hidden' })
  })

  it('no press while composing; a release of another pointer or button is ignored', () => {
    const m = mounted(doc(p('A')))
    const events: ActivateEvent[] = []
    storageOf(m.e).onActivate((ev) => events.push(ev))
    const block = { id: idAt(m.e, [0]), path: [0] }
    m.e.view!.composing = true
    storageOf(m.e).beginPointer(block, { clientX: 0, clientY: 0 })
    pointerAt(document, 'pointerup', 0, 0)
    expect(events).toHaveLength(0)
    m.e.view!.composing = false
    storageOf(m.e).beginPointer(block, { clientX: 0, clientY: 0, pointerId: 1 })
    document.dispatchEvent(Object.assign(new MouseEvent('pointerup', { bubbles: true }), { pointerId: 2 }))
    pointerAt(document, 'pointerup', 0, 0, { button: 2 })
    expect(events).toHaveLength(0)
    document.dispatchEvent(Object.assign(new MouseEvent('pointerup', { bubbles: true }), { pointerId: 1 }))
    expect(events).toHaveLength(1)
  })

  it('auto-scroll scrolls a scrollable editor root itself', () => {
    const m = mounted(doc(p('A'), p('B'), p('C')))
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 20 }],
        [[1], { left: 0, top: 30, width: 200, height: 20 }],
        [[2], { left: 0, top: 60, width: 200, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 80 },
    )
    m.host.style.overflowY = 'auto'
    Object.defineProperty(m.host, 'scrollHeight', { value: 1000, configurable: true })
    Object.defineProperty(m.host, 'clientHeight', { value: 80, configurable: true })
    expect(scrollParent(m.host)).toBe(m.host)
    storageOf(m.e).beginPointer({ id: idAt(m.e, [0]), path: [0] }, { clientX: -10, clientY: 10 })
    pointerAt(document, 'pointermove', -10, 78)
    expect(m.host.scrollTop).toBeGreaterThan(0)
    storageOf(m.e).cancelDrag()
  })
})

describe('targetAt ties', () => {
  it('the nearest line wins when another depth has the same left edge', () => {
    const m = mounted(doc(quote(p('q')), p('X'), p('P')))
    m.boxes(
      [
        [[0], { left: 0, top: 0, width: 200, height: 20 }],
        [[0, 0], { left: 0, top: 0, width: 200, height: 20 }],
        [[1], { left: 0, top: 30, width: 200, height: 20 }],
        [[2], { left: 0, top: 60, width: 200, height: 20 }],
      ],
      { left: 0, top: 0, width: 200, height: 80 },
    )
    expect(targetAt(m.e.view!, 10, 25, [[2]])?.target).toEqual(t([], 1))
    expect(targetAt(m.e.view!, 10, 19, [[2]])?.target).toEqual(t([0], 1))
  })
})

describe('review round 2', () => {
  const pointerAt = (type: string, x: number, y: number) =>
    document.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }))
  const flat = (shift = 0) =>
    [
      [[0], { left: 0, top: 0 + shift, width: 200, height: 20 }],
      [[1], { left: 0, top: 30 + shift, width: 200, height: 20 }],
      [[2], { left: 0, top: 60 + shift, width: 200, height: 20 }],
    ] as [Path, Box][]

  it('a scroll inside the root measures the targets again; the root’s and its ancestors’ do not', () => {
    const m = mounted(doc(p('A'), p('B'), p('C')))
    m.boxes(flat(), { left: 0, top: 0, width: 200, height: 200 })
    const reads = vi.fn()
    for (const path of [[0], [1], [2]]) {
      const dom = m.e.view!.renderer.elementAt(path)!
      const read = dom.getBoundingClientRect
      dom.getBoundingClientRect = () => {
        reads()
        return read()
      }
    }
    storageOf(m.e).beginPointer({ id: idAt(m.e, [0]), path: [0] }, { clientX: -10, clientY: 10 })
    pointerAt('pointermove', -10, 70)
    expect(stateOf(m.e).dragging?.target).toEqual(t([], 3))
    const before = reads.mock.calls.length
    // The page (an ancestor) scrolls: nothing is measured again.
    document.dispatchEvent(new Event('scroll'))
    m.host.dispatchEvent(new Event('scroll'))
    expect(reads.mock.calls.length).toBe(before)
    // A scrollable block inside the root scrolls: the blocks moved against the root.
    m.boxes(flat(40), { left: 0, top: 0, width: 200, height: 200 })
    m.e.view!.renderer.elementAt([1])!.dispatchEvent(new Event('scroll'))
    expect(stateOf(m.e).dragging?.target).toEqual(t([], 2))
    storageOf(m.e).cancelDrag()
  })

  it('the own-key mark of a keymap run without a keydown does not outlive it', async () => {
    const m = mounted(doc(p('A'), p('B')), sel([1, 0], 0))
    expect(m.e.runKeymap('Mod-Shift-ArrowUp')).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    storageOf(m.e).setHover({ id: idAt(m.e, [0]), path: [0] })
    m.e.view!.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(stateOf(m.e)).toMatchObject({ hover: null, via: 'hidden' })
  })
})
