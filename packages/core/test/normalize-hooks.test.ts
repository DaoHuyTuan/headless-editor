import { describe, expect, it } from 'vitest'
import type { ElementNode, Node, Path } from '../src/model/types'
import { definePlugin } from '../src/plugin/define'
import { createTestEditor, doc, el, sel, txt } from '../src/testing/index'
import { nested, testBold, testParagraph } from './fixtures'

const p = (...children: (Node | string)[]): ElementNode =>
  el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))

/** A plugin whose `normalize` hook records every entry it is called for (`type` or `"text"`, and the path). */
function recorder() {
  const seen: string[] = []
  const plugin = definePlugin({
    name: 'recorder',
    normalize: ([node, path]: [Node, Path]) => {
      seen.push(`${'text' in node ? JSON.stringify(node.text) : node.type}@${path.join('.')}`)
    },
  })
  return { plugin, seen }
}

describe('plugin normalize hooks: which entries they see', () => {
  it('on load, every node entry (opaque descendants aside)', () => {
    const { plugin, seen } = recorder()
    createTestEditor({ plugins: [...nested, plugin], doc: doc(el('quote', p('a'), p('b')), p('c')) })
    expect(seen).toEqual(['quote@0', 'paragraph@0.0', '"a"@0.0.0', 'paragraph@0.1', '"b"@0.1.0', 'paragraph@1', '"c"@1.0'])
  })

  it('on an edit, the touched elements, their ancestors and the inline content of those only', () => {
    const { plugin, seen } = recorder()
    const ed = createTestEditor({
      plugins: [...nested, plugin],
      doc: doc(p('x'), el('quote', p('a'), p('b')), p('c')),
      selection: sel([1, 1, 0], 1),
    })
    seen.length = 0
    const tr = ed.createTransaction()
    tr.insertText('!')
    ed.dispatch(tr)
    expect(seen).toEqual(['quote@1', 'paragraph@1.1', '"b!"@1.1.0'])
  })

  it('a node whose own data changed is visited (set_node_data)', () => {
    const { plugin, seen } = recorder()
    const ed = createTestEditor({ plugins: [...nested, plugin], doc: doc(p('x'), el('quote', p('a'))), selection: sel([0, 0], 1) })
    seen.length = 0
    let tr = ed.createTransaction()
    tr.setNodeData([1], { foo: 1 })
    ed.dispatch(tr)
    expect(seen).toEqual(['quote@1'])
    seen.length = 0
    tr = ed.createTransaction()
    tr.setNodeData([1, 0], { foo: 1 })
    ed.dispatch(tr)
    expect(seen).toEqual(['quote@1', 'paragraph@1.0', '"a"@1.0.0'])
  })

  describe('structural edits in tables', () => {
    const cell = (s: string) => el('tableCell', p(s))
    const table = () => el('table', el('tableRow', cell('a'), cell('b')), el('tableRow', cell('c'), cell('d')))
    const setup = (...blocks: ElementNode[]) => {
      const { plugin, seen } = recorder()
      const ed = createTestEditor({ plugins: [...nested, plugin], doc: doc(...blocks), selection: sel([0, 0], 1) })
      seen.length = 0
      const edit = (fn: (tr: ReturnType<typeof ed.createTransaction>) => void) => {
        seen.length = 0
        const tr = ed.createTransaction()
        fn(tr)
        ed.dispatch(tr)
        return [...seen]
      }
      return { ed, seen, edit }
    }

    it('a row moved within its table visits the table (the moved row itself is unchanged)', () => {
      const { edit } = setup(p('x'), table())
      expect(edit((tr) => tr.apply({ type: 'move_node', path: [1, 0], newPath: [1, 1] }))).toEqual(['table@1'])
    })

    it('a removed cell visits the table and the row', () => {
      const { edit } = setup(p('x'), table())
      expect(edit((tr) => tr.removeNode([1, 0, 1]))).toEqual(['table@1', 'tableRow@1.0'])
    })

    it('a row moved across tables visits both tables', () => {
      const { edit } = setup(table(), p('x'), table())
      expect(edit((tr) => tr.apply({ type: 'move_node', path: [0, 0], newPath: [2, 0] }))).toEqual(['table@0', 'table@2'])
    })

    it('an inserted table visits its whole subtree', () => {
      const { edit } = setup(p('x'))
      expect(edit((tr) => tr.insertNode([1], table()))).toEqual([
        'table@1',
        'tableRow@1.0',
        'tableCell@1.0.0',
        'paragraph@1.0.0.0',
        '"a"@1.0.0.0.0',
        'tableCell@1.0.1',
        'paragraph@1.0.1.0',
        '"b"@1.0.1.0.0',
        'tableRow@1.1',
        'tableCell@1.1.0',
        'paragraph@1.1.0.0',
        '"c"@1.1.0.0.0',
        'tableCell@1.1.1',
        'paragraph@1.1.1.0',
        '"d"@1.1.1.0.0',
      ])
    })

    it('setContent visits every entry', () => {
      const { ed, seen } = setup(p('x'))
      ed.setContent(doc(p('y'), el('quote', p('z'))))
      expect(seen).toEqual(['paragraph@0', '"y"@0.0', 'quote@1', 'paragraph@1.0', '"z"@1.0.0'])
    })
  })

  it('undo and redo visit what they touch', () => {
    const { plugin, seen } = recorder()
    const ed = createTestEditor({ plugins: [...nested, plugin], doc: doc(p('x'), el('quote', p('a'))), selection: sel([1, 0, 0], 1) })
    const tr = ed.createTransaction()
    tr.insertText('!')
    ed.dispatch(tr)
    seen.length = 0
    ed.commands.undo()
    expect(seen).toEqual(['quote@1', 'paragraph@1.0', '"a"@1.0.0'])
    seen.length = 0
    ed.commands.redo()
    expect(seen).toEqual(['quote@1', 'paragraph@1.0', '"a!"@1.0.0'])
  })

  it('a hook still sees an entry whose path an earlier hook shifted', () => {
    const seen: string[] = []
    const adder = definePlugin({
      name: 'adder',
      priority: 200,
      normalize: ([node, path], tr) => {
        if ('type' in node && node.type === 'paragraph' && path.length === 1 && path[0] === 0 && tr.doc.children.length === 2)
          tr.insertNode([0], el('paragraph', txt('new')))
      },
    })
    const spy = definePlugin({
      name: 'spy',
      normalize: ([node, path]) => {
        if ('text' in node) seen.push(`${node.text}@${path.join('.')}`)
      },
    })
    const ed = createTestEditor({ plugins: [testParagraph, adder, spy], doc: doc(p('a'), p('b')), selection: sel([0, 0], 1) })
    seen.length = 0
    const tr = ed.createTransaction()
    tr.insertText('!')
    ed.dispatch(tr)
    expect(ed.state.doc.children).toHaveLength(3)
    expect(seen).toContain('a!@1.0')
  })
})

describe('plugin normalize hooks: per-keystroke cost does not grow with the doc', () => {
  const N = 5000
  const setup = () => {
    let calls = 0
    const noop = definePlugin({ name: 'noop', normalize: () => void calls++ })
    const blocks = Array.from({ length: N }, (_, i) => el('paragraph', txt(`paragraph number ${i}`)))
    const ed = createTestEditor({ plugins: [testParagraph, testBold, noop], doc: doc(...blocks), selection: sel([N / 2, 0], 5) })
    return { ed, calls: () => calls, reset: () => void (calls = 0) }
  }

  it('a keystroke calls a hook for a handful of entries, not every node', () => {
    const { ed, calls, reset } = setup()
    reset()
    const tr = ed.createTransaction()
    tr.insertText('x')
    ed.dispatch(tr)
    expect(calls()).toBeLessThan(10)
  })

  // A generous bound (as in normalize-flat-perf), so the suite does not flake on slow machines.
  it('typing, Enter and Backspace stay fast in 5000 paragraphs with a no-op hook', () => {
    const { ed } = setup()
    const time = (fn: () => void, n: number) => {
      let best = Infinity
      for (let r = 0; r < 3; r++) {
        const t0 = performance.now()
        for (let k = 0; k < n; k++) fn()
        best = Math.min(best, (performance.now() - t0) / n)
      }
      return best
    }
    const type = () => {
      const tr = ed.createTransaction()
      tr.insertText('x')
      ed.dispatch(tr)
    }
    const enterBack = () => {
      let tr = ed.createTransaction()
      tr.splitBlock()
      ed.dispatch(tr)
      tr = ed.createTransaction()
      tr.deleteBackward()
      ed.dispatch(tr)
    }
    type()
    enterBack()
    expect(time(type, 20)).toBeLessThan(60)
    expect(time(enterBack, 10)).toBeLessThan(200)
    expect(ed.state.doc.children).toHaveLength(N)
  })
})
