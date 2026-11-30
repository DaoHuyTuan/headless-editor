// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  definePlugin,
  findPathById,
  getNode,
  isElement,
  type AnyPlugin,
  type Command,
  type DeepReadonly,
  type Doc,
  type Editor,
  type ElementNode,
  type Node,
  type Path,
  type Selection,
} from '@penline/core'
import { atomEl, createTestEditor, doc, el, sel, txt } from '@penline/core/testing'
import { blockHandle, type BlockHandleStorage } from '@penline/block-handle'
import { blockquote } from '@penline/blockquote'
import { codeBlock } from '@penline/code-block'
import { image } from '@penline/image'
import { lists } from '@penline/list'
import { paragraph } from '@penline/paragraph'
import { tablePlugins } from '@penline/table'
import { togglePlugins } from '@penline/toggle'
import {
  blockMenu,
  defaultBlockMenuItems,
  filterBlockMenuItems,
  runBlockMenuItem,
  type BlockMenuItem,
  type BlockMenuOptions,
  type BlockMenuStorage,
  type BlockMenuTarget,
} from '../src/index'

type AnyEditor = Editor<readonly AnyPlugin[]>

const p = (text: string) => el('paragraph', txt(text))
const li = (...children: Node[]) => el('listItem', ...children)
const ul = (...children: Node[]) => el('bulletList', ...children)
const quote = (...children: Node[]) => el('blockquote', ...children)
const code = (text: string) => el('codeBlock', txt(text))
const toggle = (summary: string, ...body: Node[]) => el('toggle', { open: true }, el('toggleSummary', txt(summary)), el('toggleBody', ...body))
const cell = (...children: Node[]) => el('tableCell', ...children)
const table = (...cells: Node[]) => el('table', el('tableRow', ...cells))
const img = () => atomEl('image', { src: 'https://example.com/a.png' })
const heading = definePlugin({ name: 'heading', node: { kind: 'block', content: 'inline*' }, data: z.object({ level: z.number().int().min(1).max(6).default(1) }) })

const BASE = [paragraph, blockquote, codeBlock, image, ...lists, ...togglePlugins, ...tablePlugins, blockHandle] as const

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

function setup(content: Doc, selection?: Selection, options: Partial<BlockMenuOptions> = {}, extra: readonly AnyPlugin[] = []) {
  return createTestEditor({ plugins: [...BASE, ...extra, blockMenu.configure(options)] as const, doc: content, selection }) as unknown as AnyEditor
}

/** A compact view: a textblock is its text (`type:` prefix unless a paragraph), a container `type[children]`, an atom its type. */
function shape(nodes: readonly DeepReadonly<Node>[]): string {
  return nodes
    .map((n) => {
      if (!isElement(n)) return n.text
      const kids = n.children ?? []
      if (kids.length > 0 && kids.every((k) => !isElement(k))) {
        const text = kids.map((k) => (isElement(k) ? '' : k.text)).join('') || '∅'
        return n.type === 'paragraph' ? text : `${n.type}:${text}`
      }
      if (kids.length === 0) return n.type
      return `${n.type}[${shape(kids)}]`
    })
    .join(', ')
}
const shapeOf = (e: AnyEditor) => shape(e.state.doc.children)
const idAt = (e: AnyEditor, path: Path) => (getNode(e.state.doc, path) as ElementNode).id
const target = (e: AnyEditor, path: Path, more: Path[] = [path]): BlockMenuTarget => ({
  id: idAt(e, path),
  path,
  blocks: more.map((q) => ({ id: idAt(e, q), path: q })),
})
const ids = (items: readonly BlockMenuItem[]) => items.map((i) => i.id)
const run = (e: AnyEditor, id: string, t: BlockMenuTarget) => {
  const item = defaultBlockMenuItems(e, t).find((i) => i.id === id)
  if (!item) throw new Error(`no item ${id}: ${ids(defaultBlockMenuItems(e, t)).join()}`)
  return runBlockMenuItem(e, item, t)
}
const undo = (e: AnyEditor) => (e.commands as unknown as { undo(): boolean }).undo()
const menuOf = (e: AnyEditor) => (e.storage as unknown as { blockMenu: BlockMenuStorage }).blockMenu
const handleOf = (e: AnyEditor) => (e.storage as unknown as { blockHandle: BlockHandleStorage }).blockHandle
const allIds = (n: DeepReadonly<Node>): string[] => (isElement(n) ? [n.id, ...(n.children ?? []).flatMap(allIds)] : [])

describe('defaultBlockMenuItems', () => {
  it('lists the turn-into items that apply, then Duplicate and Delete', () => {
    const e = setup(doc(p('A'), p('B')))
    const items = defaultBlockMenuItems(e, target(e, [1]))
    expect(ids(items)).toEqual(['bulletList', 'orderedList', 'taskList', 'toggle', 'blockquote', 'codeBlock', 'duplicate', 'delete'])
    expect(items.filter((i) => i.group === 'Turn into').length).toBe(6)
    expect(items.every((i) => typeof i.command === 'function')).toBe(true)
  })

  it('a list item offers Text and the other list types, not its own', () => {
    const e = setup(doc(ul(li(p('x')), li(p('y')))))
    expect(ids(defaultBlockMenuItems(e, target(e, [0, 1])))).toEqual([
      'paragraph',
      'orderedList',
      'taskList',
      'toggle',
      'blockquote',
      'codeBlock',
      'duplicate',
      'delete',
    ])
  })

  it('an atom has only Duplicate and Delete', () => {
    const e = setup(doc(p('A'), img()))
    expect(ids(defaultBlockMenuItems(e, target(e, [1])))).toEqual(['duplicate', 'delete'])
  })

  it('needs the plugins: no quote, lists, toggle or code block without them', () => {
    const e = createTestEditor({ plugins: [paragraph, blockHandle, blockMenu] as const, doc: doc(p('A')) }) as unknown as AnyEditor
    expect(ids(defaultBlockMenuItems(e, target(e, [0])))).toEqual(['duplicate', 'delete'])
  })

  it('offers headings only when a heading node exists, hiding the level the block has', () => {
    const e = setup(doc(p('A'), el('heading', { level: 2 }, txt('H'))), undefined, {}, [heading])
    expect(ids(defaultBlockMenuItems(e, target(e, [0]))).slice(0, 3)).toEqual(['heading1', 'heading2', 'heading3'])
    const h = ids(defaultBlockMenuItems(e, target(e, [1])))
    expect(h.slice(0, 3)).toEqual(['paragraph', 'heading1', 'heading3'])
    expect(run(e, 'heading1', target(e, [0]))).toBe(true)
    expect(shapeOf(e)).toBe('heading:A, heading:H')
  })

  it('asks can() for that block: a quote of one paragraph can become a toggle, one of two cannot', () => {
    const e = setup(doc(quote(p('a')), quote(p('b'), p('c'))))
    expect(ids(defaultBlockMenuItems(e, target(e, [0])))).toContain('toggle')
    expect(ids(defaultBlockMenuItems(e, target(e, [1])))).not.toContain('toggle')
  })

  it('judges the block, not the editor selection', () => {
    // The caret is in the list item: the list items of the paragraph are still offered.
    const e = setup(doc(ul(li(p('x'))), p('B')), sel([0, 0, 0, 0], 0))
    expect(ids(defaultBlockMenuItems(e, target(e, [1])))).toContain('bulletList')
    expect(ids(defaultBlockMenuItems(e, target(e, [0, 0])))).not.toContain('bulletList')
  })
})

describe('turn into', () => {
  it('a paragraph into a quote acts on that block and maps the selection back (one undo step)', () => {
    const e = setup(doc(p('A'), p('B'), p('C')), sel([0, 0], 1))
    const before = e.state.doc
    expect(run(e, 'blockquote', target(e, [2]))).toBe(true)
    expect(shapeOf(e)).toBe('A, B, blockquote[C]')
    expect(e.state.selection).toEqual(sel([0, 0], 1))
    undo(e)
    expect(e.state.doc).toEqual(before)
  })

  it('keeps a caret that was inside the block, at its new path', () => {
    const e = setup(doc(p('A'), p('Bee')), sel([1, 0], 2))
    run(e, 'blockquote', target(e, [1]))
    expect(e.state.selection).toEqual(sel([1, 0, 0], 2))
  })

  it('a list item into a paragraph lifts it out of the list', () => {
    const e = setup(doc(p('a'), ul(li(p('x')), li(p('y')), li(p('z')))))
    expect(run(e, 'paragraph', target(e, [1, 1]))).toBe(true)
    expect(shapeOf(e)).toBe('a, bulletList[listItem[x]], y, bulletList[listItem[z]]')
  })

  it('a nested list item into a paragraph becomes a paragraph of the parent item (one undo step)', () => {
    const e = setup(doc(ul(li(p('one'), ul(li(p('nested')))), li(p('two')))), sel([0, 1, 0, 0], 2))
    const before = e.state.doc
    expect(run(e, 'paragraph', target(e, [0, 0, 1, 0]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[one, nested], listItem[two]]')
    expect(e.state.selection).toEqual(sel([0, 1, 0, 0], 2))
    undo(e)
    expect(e.state.doc).toEqual(before)
  })

  it('a nested item between siblings splits its list; its own children stay after it', () => {
    const e = setup(doc(ul(li(p('one'), ul(li(p('a')), li(p('b'), el('orderedList', li(p('c')))), li(p('d')))))))
    expect(run(e, 'paragraph', target(e, [0, 0, 1, 1]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[one, bulletList[listItem[a]], b, orderedList[listItem[c]], bulletList[listItem[d]]]]')
  })

  it('a nested list item into a quote: lifted into the parent item, then wrapped', () => {
    const e = setup(doc(ul(li(p('one'), ul(li(p('nested')))))))
    expect(run(e, 'blockquote', target(e, [0, 0, 1, 0]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[one, blockquote[nested]]]')
  })

  it('a list item into another list type, a quote, a code block', () => {
    const e = setup(doc(ul(li(p('x')), li(p('y')))))
    expect(run(e, 'orderedList', target(e, [0, 1]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[x]], orderedList[listItem[y]]')
    const q = setup(doc(ul(li(p('x')))))
    expect(run(q, 'blockquote', target(q, [0, 0]))).toBe(true)
    expect(shapeOf(q)).toBe('blockquote[x]')
    const c = setup(doc(ul(li(p('x')))))
    expect(run(c, 'codeBlock', target(c, [0, 0]))).toBe(true)
    expect(shapeOf(c)).toBe('codeBlock:x')
  })

  it('a whole list into another list type converts it', () => {
    const e = setup(doc(ul(li(p('x')), li(p('y')))))
    expect(run(e, 'taskList', target(e, [0]))).toBe(true)
    expect(shapeOf(e)).toBe('taskList[taskItem[x], taskItem[y]]')
  })

  it('a paragraph inside a quote into a quote nests one (not a lift)', () => {
    const e = setup(doc(quote(p('a'), p('b'))))
    expect(run(e, 'blockquote', target(e, [0, 1]))).toBe(true)
    expect(shapeOf(e)).toBe('blockquote[a, blockquote[b]]')
  })

  it('a second paragraph of a list item into a list nests a list there', () => {
    const e = setup(doc(ul(li(p('x'), p('y')))))
    expect(run(e, 'orderedList', target(e, [0, 0, 1]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[x, orderedList[listItem[y]]]]')
  })

  it('quote, toggle and code block back into text', () => {
    const q = setup(doc(quote(p('a'), p('b'))))
    expect(run(q, 'paragraph', target(q, [0]))).toBe(true)
    expect(shapeOf(q)).toBe('a, b')
    const t = setup(doc(toggle('s', p('b'))))
    expect(run(t, 'paragraph', target(t, [0]))).toBe(true)
    expect(shapeOf(t)).toBe('s, b')
    const c = setup(doc(code('x')))
    expect(run(c, 'paragraph', target(c, [0]))).toBe(true)
    expect(shapeOf(c)).toBe('x')
  })

  it('a paragraph into a toggle, a code block, a list; a block in a table cell too', () => {
    const t = setup(doc(p('a')))
    expect(run(t, 'toggle', target(t, [0]))).toBe(true)
    expect(shapeOf(t)).toBe('toggle[toggleSummary:a, toggleBody[∅]]')
    const c = setup(doc(p('a')))
    expect(run(c, 'codeBlock', target(c, [0]))).toBe(true)
    expect(shapeOf(c)).toBe('codeBlock:a')
    const l = setup(doc(table(cell(p('a'), p('b')))))
    expect(run(l, 'bulletList', target(l, [0, 0, 0, 1]))).toBe(true)
    expect(shapeOf(l)).toBe('table[tableRow[tableCell[a, bulletList[listItem[b]]]]]')
  })

  it('several selected paragraphs turn together, one list item each', () => {
    const e = setup(doc(p('a'), p('b'), p('c')), sel([0, 0], 0, [1, 0], 1))
    expect(run(e, 'bulletList', target(e, [0], [[0], [1]]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[a], listItem[b]], c')
  })
})

describe('duplicate', () => {
  it('inserts a deep copy with fresh ids right after, caret at its start', () => {
    const e = setup(doc(p('A'), quote(p('x'), ul(li(p('n')))), p('C')))
    expect(run(e, 'duplicate', target(e, [1]))).toBe(true)
    expect(shapeOf(e)).toBe('A, blockquote[x, bulletList[listItem[n]]], blockquote[x, bulletList[listItem[n]]], C')
    const a = allIds(getNode(e.state.doc, [1]))
    const b = allIds(getNode(e.state.doc, [2]))
    expect(b.filter((id) => a.includes(id))).toEqual([])
    expect(new Set(b).size).toBe(b.length)
    expect(e.state.selection).toEqual(sel([2, 0, 0], 0))
    undo(e)
    expect(shapeOf(e)).toBe('A, blockquote[x, bulletList[listItem[n]]], C')
  })

  it('a whole list: the list plugin merges the two adjacent lists into one', () => {
    const e = setup(doc(ul(li(p('x')))))
    expect(run(e, 'duplicate', target(e, [0]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[x], listItem[x]]')
    expect(e.state.selection).toEqual(sel([0, 1, 0, 0], 0))
  })

  it('a nested list item and an atom', () => {
    const e = setup(doc(ul(li(p('x')), li(p('y'))), img()))
    expect(run(e, 'duplicate', target(e, [0, 0]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[x], listItem[x], listItem[y]], image')
    expect(run(e, 'duplicate', target(e, [1]))).toBe(true)
    expect(shapeOf(e)).toBe('bulletList[listItem[x], listItem[x], listItem[y]], image, image')
  })

  it('all the blocks of the run, in order, after the last', () => {
    const e = setup(doc(p('a'), p('b'), p('c')), sel([0, 0], 0, [1, 0], 1))
    expect(run(e, 'duplicate', target(e, [1], [[0], [1]]))).toBe(true)
    expect(shapeOf(e)).toBe('a, b, a, b, c')
  })
})

describe('delete', () => {
  it('removes the block; the caret goes to the next block, else the previous one (one undo step)', () => {
    const e = setup(doc(p('A'), p('Bee'), p('C')), sel([1, 0], 1))
    const before = e.state.doc
    expect(run(e, 'delete', target(e, [1]))).toBe(true)
    expect(shapeOf(e)).toBe('A, C')
    expect(e.state.selection).toEqual(sel([1, 0], 0))
    undo(e)
    expect(e.state.doc).toEqual(before)
    expect(run(e, 'delete', target(e, [2]))).toBe(true)
    expect(shapeOf(e)).toBe('A, Bee')
    expect(e.state.selection).toEqual(sel([1, 0], 3))
  })

  it('an only list item takes its list; an only quote child its quote', () => {
    const e = setup(doc(p('A'), ul(li(p('x'))), quote(p('q')), p('C')))
    expect(run(e, 'delete', target(e, [1, 0]))).toBe(true)
    expect(shapeOf(e)).toBe('A, blockquote[q], C')
    expect(run(e, 'delete', target(e, [1, 0]))).toBe(true)
    expect(shapeOf(e)).toBe('A, C')
  })

  it('leaves an empty paragraph where the parent needs a block (the doc, a cell, a toggle body)', () => {
    const d = setup(doc(p('A')))
    expect(run(d, 'delete', target(d, [0]))).toBe(true)
    expect(shapeOf(d)).toBe('∅')
    expect(d.state.selection).toEqual(sel([0, 0], 0))
    const c = setup(doc(table(cell(p('a'))), p('Z')))
    expect(run(c, 'delete', target(c, [0, 0, 0, 0]))).toBe(true)
    expect(shapeOf(c)).toBe('table[tableRow[tableCell[∅]]], Z')
    const t = setup(doc(toggle('s', p('b'))))
    expect(run(t, 'delete', target(t, [0, 1, 0]))).toBe(true)
    expect(shapeOf(t)).toBe('toggle[toggleSummary:s, toggleBody[∅]]')
  })

  it('every block of the run', () => {
    const e = setup(doc(p('a'), p('b'), p('c')), sel([0, 0], 0, [1, 0], 1))
    expect(run(e, 'delete', target(e, [0], [[0], [1]]))).toBe(true)
    expect(shapeOf(e)).toBe('c')
    expect(e.state.selection).toEqual(sel([0, 0], 0))
  })
})

describe('runBlockMenuItem', () => {
  it('a failing command item changes nothing', () => {
    const e = setup(doc(p('A'), p('B')))
    const before = e.state
    const bad: BlockMenuItem = {
      id: 'bad',
      title: 'Bad',
      command: (): Command => ({ tr }) => {
        tr.removeNode([0])
        return false
      },
    }
    expect(runBlockMenuItem(e, bad, target(e, [0]))).toBe(false)
    expect(e.state).toBe(before)
    const throws: BlockMenuItem = {
      id: 'throws',
      title: 'Throws',
      command: (): Command => ({ tr }) => {
        tr.removeNode([0])
        throw new Error('boom')
      },
    }
    expect(runBlockMenuItem(e, throws, target(e, [0]))).toBe(false)
    expect(e.state).toBe(before)
    expect(errors).toHaveBeenCalledTimes(1)
    errors.mockClear()
  })

  it('runs an imperative item with the editor and the target, and can check without dispatching', () => {
    const e = setup(doc(p('A')))
    const seen: string[] = []
    const item: BlockMenuItem = { id: 'r', title: 'R', run: (ed, t) => void seen.push(`${ed === e}:${t.id}`) }
    expect(runBlockMenuItem(e, item, target(e, [0]))).toBe(true)
    expect(seen).toEqual([`true:${idAt(e, [0])}`])
    const del = defaultBlockMenuItems(e, target(e, [0])).find((i) => i.id === 'delete')!
    const before = e.state
    expect(runBlockMenuItem(e, del, target(e, [0]), { dispatch: false })).toBe(true)
    expect(e.state).toBe(before)
  })

  it('re-finds the blocks by id after the doc changed', () => {
    const e = setup(doc(p('A'), p('B')))
    const t = target(e, [1])
    // Move B to the top: the stale path [1] now points at A.
    ;(e.commands as unknown as { moveBlock(from: Path, to: { parent: Path; index: number }): boolean }).moveBlock(findPathById(e.state.doc, t.id)!, { parent: [], index: 0 })
    const del = defaultBlockMenuItems(e, t).find((i) => i.id === 'delete')!
    expect(runBlockMenuItem(e, del, t)).toBe(true)
    expect(shapeOf(e).includes('B')).toBe(false)
  })
})

describe('filterBlockMenuItems', () => {
  it('matches title and keywords, case-insensitively', () => {
    const items: BlockMenuItem[] = [
      { id: 'a', title: 'Quote', keywords: ['blockquote'], run: () => true },
      { id: 'b', title: 'Delete', keywords: ['remove'], run: () => true },
    ]
    expect(ids(filterBlockMenuItems(items, ''))).toEqual(['a', 'b'])
    expect(ids(filterBlockMenuItems(items, 'REM'))).toEqual(['b'])
    expect(ids(filterBlockMenuItems(items, 'quo'))).toEqual(['a'])
  })
})

describe('storage', () => {
  function mounted(content: Doc, selection?: Selection, options: Partial<BlockMenuOptions> = {}) {
    const e = setup(content, selection, options)
    const host = document.createElement('div')
    document.body.append(host)
    e.mount(host)
    return e
  }

  it('registers on the handle while mounted (popup), and opens on activation', () => {
    const e = mounted(doc(p('A'), p('B')))
    expect(handleOf(e).getState().popup).toBe(true)
    const anchor = new DOMRect(1, 2, 3, 4)
    handleOf(e).activate({ id: idAt(e, [1]), path: [1] }, { anchor, source: 'keyboard' })
    const s = menuOf(e).getState()
    expect(s.open).toBe(true)
    expect(s.block?.id).toBe(idAt(e, [1]))
    expect(s.block?.blocks.map((b) => b.id)).toEqual([idAt(e, [1])])
    expect(s.anchor).toBe(anchor)
    expect(s.source).toBe('keyboard')
    expect(ids(s.items)).toContain('delete')
    expect(s.index).toBe(0)
    e.unmount()
    expect(handleOf(e).getState().popup).toBe(false)
    expect(menuOf(e).getState().open).toBe(false)
  })

  it('opens on the selected run when the block is in it', () => {
    const e = mounted(doc(p('a'), p('b'), p('c')), sel([0, 0], 0, [1, 0], 1))
    menuOf(e).open({ id: idAt(e, [1]), path: [1] })
    expect(menuOf(e).getState().block?.blocks.map((b) => b.path)).toEqual([[0], [1]])
  })

  it('moves the highlight (wrapping), filters by query, selects and closes', () => {
    const e = mounted(doc(p('A'), p('B')))
    const m = menuOf(e)
    const changes = vi.fn()
    m.subscribe(changes)
    m.open({ id: idAt(e, [1]), path: [1] })
    const n = m.getState().items.length
    m.move(-1)
    expect(m.getState().index).toBe(n - 1)
    m.move(1)
    expect(m.getState().index).toBe(0)
    m.setQuery('dup')
    expect(ids(m.getState().items)).toEqual(['duplicate'])
    expect(m.getState().index).toBe(0)
    expect(m.select()).toBe(true)
    expect(shapeOf(e)).toBe('A, B, B')
    expect(m.getState().open).toBe(false)
    expect(changes).toHaveBeenCalled()
  })

  it('a failing item keeps the menu open', () => {
    const bad: BlockMenuItem = { id: 'bad', title: 'Bad', command: () => () => false }
    const e = mounted(doc(p('A')), undefined, { items: [bad] })
    menuOf(e).open({ id: idAt(e, [0]), path: [0] })
    expect(menuOf(e).select(0)).toBe(false)
    expect(menuOf(e).getState().open).toBe(true)
  })

  it('the items option: an array, or a function of the defaults', () => {
    const extra: BlockMenuItem = { id: 'x', title: 'X', run: () => true }
    const e = mounted(doc(p('A')), undefined, {
      items: ({ defaults, block }) => [extra, ...defaults.filter((i) => i.id !== 'duplicate' && block.id !== '')],
    })
    menuOf(e).open({ id: idAt(e, [0]), path: [0] })
    const got = ids(menuOf(e).getState().items)
    expect(got[0]).toBe('x')
    expect(got).not.toContain('duplicate')
    expect(got).toContain('delete')
  })

  it('follows the block through doc changes, and closes when it is removed', () => {
    const e = mounted(doc(p('A'), p('B')))
    const m = menuOf(e)
    const id = idAt(e, [1])
    m.open({ id, path: [1] })
    ;(e.commands as unknown as { moveBlock(from: Path, to: { parent: Path; index: number }): boolean }).moveBlock([1], { parent: [], index: 0 })
    expect(m.getState().open).toBe(true)
    expect(m.getState().block?.path).toEqual([0])
    e.dispatch(e.createTransaction().removeNode([0]))
    expect(m.getState().open).toBe(false)
  })

  it('close({ focus }) gives the focus back to the editor after a pointer open', () => {
    const e = mounted(doc(p('A')))
    const focus = vi.spyOn(e.view!, 'focus')
    menuOf(e).open({ id: idAt(e, [0]), path: [0] }, { source: 'pointer' })
    menuOf(e).close({ focus: true })
    expect(focus).toHaveBeenCalled()
    expect(menuOf(e).getState().open).toBe(false)
  })

  it('close({ focus }) after a keyboard open asks the handle to focus that block', () => {
    const e = mounted(doc(p('A'), p('B')))
    const asked = vi.spyOn(handleOf(e), 'focusHandle').mockReturnValue(true)
    const block = { id: idAt(e, [1]), path: [1] }
    menuOf(e).open(block, { source: 'keyboard' })
    menuOf(e).close({ focus: true })
    expect(asked).toHaveBeenCalledWith(block)
  })

  it('activating the handle of the open block closes the menu (a toggle); another block reopens it', () => {
    const e = mounted(doc(p('A'), p('B')))
    const focus = vi.spyOn(e.view!, 'focus')
    const a = { id: idAt(e, [0]), path: [0] }
    handleOf(e).activate(a, { source: 'pointer' })
    expect(menuOf(e).getState().open).toBe(true)
    handleOf(e).activate(a, { source: 'pointer' })
    expect(menuOf(e).getState().open).toBe(false)
    expect(focus).toHaveBeenCalled()
    handleOf(e).activate(a, { source: 'pointer' })
    handleOf(e).activate({ id: idAt(e, [1]), path: [1] }, { source: 'pointer' })
    expect(menuOf(e).getState()).toMatchObject({ open: true, block: { id: idAt(e, [1]) } })
  })

  it('builds the items once per doc, however many trs one dispatch commits', () => {
    // A plugin appending a doc change: one dispatch, two committed trs, two onUpdate calls.
    const appender = definePlugin({
      name: 'appender',
      appendTransaction: (trs, _old, state, ctx) => {
        if (!trs.some((t) => t.meta.origin === 'command') || state.doc.children.length > 3) return null
        const tr = ctx.editor.createTransaction()
        tr.insertNode([state.doc.children.length], el('paragraph', txt('appended')) as ElementNode)
        return tr
      },
    })
    const built = vi.fn(({ defaults }: { defaults: readonly BlockMenuItem[] }) => defaults)
    const e = createTestEditor({ plugins: [...BASE, appender, blockMenu.configure({ items: built })] as const, doc: doc(p('A'), p('B')) }) as unknown as AnyEditor
    const host = document.createElement('div')
    document.body.append(host)
    e.mount(host)
    menuOf(e).open({ id: idAt(e, [0]), path: [0] })
    expect(built).toHaveBeenCalledTimes(1)
    ;(e.commands as unknown as { moveBlock(from: Path, to: { parent: Path; index: number }): boolean }).moveBlock([1], { parent: [], index: 0 })
    expect(shapeOf(e)).toBe('B, A, appended')
    expect(built).toHaveBeenCalledTimes(2)
  })

  it('destroy closes and unregisters', () => {
    const e = mounted(doc(p('A')))
    menuOf(e).open({ id: idAt(e, [0]), path: [0] })
    e.destroy()
    expect(menuOf(e).getState().open).toBe(false)
  })
})
