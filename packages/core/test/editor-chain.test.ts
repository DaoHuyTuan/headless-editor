import { describe, expect, it } from 'vitest'
import { createSelection } from '../src/model/selection'
import { definePlugin } from '../src/index'
import type { AnyPlugin, Command, Transaction } from '../src/index'
import type { Doc, Node, Selection } from '../src/model/types'
import { createTestEditor, doc, el, sel, stripIds, txt } from '../src/testing/index'
import { testBold, testParagraph } from './fixtures'

const p = (...children: (Node | string)[]) => el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))

function setup<const E extends readonly AnyPlugin[] = []>(
  content: Doc = doc(p('ab')),
  selection: Selection = sel([0, 0], 2),
  extra: E = [] as unknown as E,
) {
  const ed = createTestEditor({ plugins: [testParagraph, testBold, ...extra], doc: content, selection })
  const trs: Transaction[] = []
  ed.on('transaction', (e) => trs.push(e.tr))
  const text = () => stripIds(ed.getJSON())
  return { ed, trs, text }
}

describe('editor.chain()', () => {
  it('runs several commands on one tr: one dispatch, one undo step', () => {
    const { ed, trs, text } = setup()
    expect(ed.chain().insertText('c').splitBlock().insertText('d').run()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('abc'), p('d'))))
    expect(trs).toHaveLength(1)
    expect(trs[0]!.meta.origin).toBe('command')
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.state.selection).toEqual(sel([0, 0], 2))
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('abc'), p('d'))))
  })

  it('gives each step the state as the tr has it so far', () => {
    const { ed } = setup()
    const seen: string[] = []
    const ok = ed
      .chain()
      .insertText('c')
      .command(({ tr, state }) => {
        seen.push(JSON.stringify(stripIds(state.doc as Doc)) === JSON.stringify(stripIds(tr.doc as Doc)) ? 'same' : 'stale')
        expect(state.selection).toEqual(tr.selection)
        return true
      })
      .run()
    expect(ok).toBe(true)
    expect(seen).toEqual(['same'])
  })

  it('dispatches nothing when a step returns false, and skips the later steps', () => {
    const { ed, trs, text } = setup()
    let ranAfter = false
    const ok = ed
      .chain()
      .insertText('c')
      .command(() => false)
      .command(() => {
        ranAfter = true
        return true
      })
      .run()
    expect(ok).toBe(false)
    expect(ranAfter).toBe(false)
    expect(trs).toHaveLength(0)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.commands.undo()).toBe(false)
  })

  it('dispatches nothing when a step rejects the tr (dev throws, like dispatching it)', () => {
    const content = doc(p('ab'))
    const prod = createTestEditor({ plugins: [testParagraph], doc: content, selection: sel([0, 0], 2), dev: false })
    const reject = ({ tr }: { tr: Transaction }) => {
      tr.rejected = 'nope'
      return true
    }
    expect(prod.chain().insertText('c').command(reject).run()).toBe(false)
    expect(stripIds(prod.getJSON())).toEqual(stripIds(content))
    const dev = createTestEditor({ plugins: [testParagraph], doc: content, selection: sel([0, 0], 2) })
    expect(() => dev.chain().insertText('c').command(reject).run()).toThrow('nope')
    expect(stripIds(dev.getJSON())).toEqual(stripIds(content))
  })

  it('a filterTransaction veto drops the whole chain', () => {
    const veto = definePlugin({ name: 'veto', filterTransaction: (tr) => !/"text":"[^"]*d/.test(JSON.stringify(tr.doc)) })
    const { ed, trs, text } = setup(undefined, undefined, [veto])
    expect(ed.chain().insertText('c').insertText('d').run()).toBe(false)
    expect(trs).toHaveLength(0)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
  })

  it('a chain that changes nothing dispatches nothing and is true', () => {
    const { ed, trs } = setup()
    expect(ed.chain().command(() => true).run()).toBe(true)
    expect(ed.chain().run()).toBe(true)
    expect(trs).toHaveLength(0)
  })

  it('can().chain() answers without dispatching', () => {
    const veto = definePlugin({ name: 'veto', filterTransaction: (tr) => !/"text":"[^"]*d/.test(JSON.stringify(tr.doc)) })
    const { ed, trs, text } = setup(undefined, undefined, [veto])
    expect(ed.can().chain().insertText('c').splitBlock().run()).toBe(true)
    expect(ed.can().chain().insertText('c').command(() => false).run()).toBe(false)
    expect(ed.can().chain().insertText('d').run()).toBe(false)
    expect(trs).toHaveLength(0)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
  })

  it('a step that dispatches throws in dev and is dropped otherwise', () => {
    const { ed, text } = setup()
    const nested = () => {
      ed.commands.insertText('x')
      return true
    }
    expect(() => ed.chain().insertText('c').command(nested).run()).toThrow(/chain/)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
    // The editor stays usable after the throw.
    expect(ed.chain().insertText('c').run()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('abc'))))

    const prod = createTestEditor({ plugins: [testParagraph], doc: doc(p('ab')), selection: sel([0, 0], 2), dev: false })
    const inner = () => {
      prod.commands.insertText('x')
      return true
    }
    expect(prod.chain().insertText('c').command(inner).run()).toBe(true)
    expect(stripIds(prod.getJSON())).toEqual(stripIds(doc(p('abc'))))
    expect(() => prod.can().chain().command(inner).run()).not.toThrow()
    expect(stripIds(prod.getJSON())).toEqual(stripIds(doc(p('abc'))))
  })

  it('with a single range, a one-command chain gives what the command alone gives', () => {
    const cases: [string, (e: ReturnType<typeof setup>['ed']) => boolean, (e: ReturnType<typeof setup>['ed']) => boolean][] = [
      ['insertText', (e) => e.commands.insertText('xy'), (e) => e.chain().insertText('xy').run()],
      ['splitBlock', (e) => e.commands.splitBlock(), (e) => e.chain().splitBlock().run()],
      ['deleteBackward', (e) => e.commands.deleteBackward(), (e) => e.chain().deleteBackward().run()],
      ['toggleMark', (e) => e.commands.toggleMark('bold'), (e) => e.chain().toggleMark('bold').run()],
      ['selectAll', (e) => e.commands.selectAll(), (e) => e.chain().selectAll().run()],
    ]
    for (const [name, alone, chained] of cases) {
      for (const range of [sel([0, 0], 1), createSelection([{ anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 2 } }])]) {
        // One after the other: each test editor restarts the id generator.
        const a = setup(doc(p('ab')), range).ed
        const okAlone = alone(a)
        const b = setup(doc(p('ab')), range).ed
        expect(chained(b), name).toBe(okAlone)
        expect(JSON.stringify(b.state.doc), name).toBe(JSON.stringify(a.state.doc))
        expect(b.state.selection, name).toEqual(a.state.selection)
        expect(b.state.storedMarks, name).toEqual(a.state.storedMarks)
        const steps = (e: typeof a) => e.getPluginState<{ undo: { ops: unknown[] }[] }>('history').undo.map((s) => s.ops)
        expect(steps(b), name).toEqual(steps(a))
      }
    }
  })

  it('runs multi-range commands at every range, in one step', () => {
    const carets = createSelection([
      { anchor: { path: [0, 0], offset: 1 }, focus: { path: [0, 0], offset: 1 } },
      { anchor: { path: [1, 0], offset: 1 }, focus: { path: [1, 0], offset: 1 } },
    ])
    const { ed, trs, text } = setup(doc(p('ab'), p('cd')), carets)
    expect(ed.chain().insertText('x').toggleMark('bold').insertText('y').run()).toBe(true)
    expect(trs).toHaveLength(1)
    const bold = (s: string) => txt(s, 'bold')
    expect(text()).toEqual(stripIds(doc(p('ax', bold('y'), 'b'), p('cx', bold('y'), 'd'))))
    expect(ed.state.selection!.ranges).toHaveLength(2)
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('ab'), p('cd'))))
    expect(ed.state.selection).toEqual(carets)
  })
})

describe('editor.chain(): review fixes', () => {
  const undoSteps = (e: { getPluginState<S>(name: string): S }) => e.getPluginState<{ undo: unknown[] }>('history').undo.length

  it('undo/redo after a doc change in the chain aborts it, keeping the history', () => {
    const { ed, text } = setup()
    ed.commands.insertText('X')
    ed.commands.insertText('Y')
    expect(undoSteps(ed)).toBe(2)
    expect(ed.chain().insertText('c').undo().run()).toBe(false)
    expect(text()).toEqual(stripIds(doc(p('abXY'))))
    expect(undoSteps(ed)).toBe(2)
    expect(ed.chain().undo().undo().run()).toBe(false)
    expect(text()).toEqual(stripIds(doc(p('abXY'))))
    expect(undoSteps(ed)).toBe(2)
    expect(ed.can().chain().insertText('c').redo().run()).toBe(false)
    // As the first step, undo applies and the later steps fold into the step below.
    expect(ed.chain().undo().insertText('z').run()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('abXz'))))
  })

  it('a composed command runs other commands on its own tr through props.commands', () => {
    const seen: string[] = []
    const composer = definePlugin({
      name: 'composer',
      commands: () => ({
        setX:
          (ok = true): Command =>
          ({ tr, state }) => {
            seen.push((state.doc.children[0]!.children![0] as { text: string }).text)
            if (!ok) return false
            tr.insertText('x')
            return true
          },
        toggleX:
          (ok = true): Command =>
          ({ commands }) =>
            commands.setX!(ok) && commands.insertText!('y'),
      }),
    })
    const { ed, trs, text } = setup(undefined, undefined, [composer])
    expect(ed.can().toggleX()).toBe(true)
    expect(ed.can().toggleX(false)).toBe(false)
    expect(ed.can().chain().insertText('c').toggleX().run()).toBe(true)
    expect(trs).toHaveLength(0)

    expect(ed.commands.toggleX()).toBe(true)
    expect(trs).toHaveLength(1)
    expect(text()).toEqual(stripIds(doc(p('abxy'))))
    expect(ed.commands.toggleX(false)).toBe(false)
    expect(trs).toHaveLength(1)

    seen.length = 0
    expect(ed.chain().insertText('c').toggleX().run()).toBe(true)
    expect(trs).toHaveLength(2)
    // The nested command sees the tr's doc so far.
    expect(seen).toEqual(['abxyc'])
    expect(text()).toEqual(stripIds(doc(p('abxycxy'))))
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('abxy'))))
  })

  it('run() runs once: a second call is false, and throws in dev', () => {
    const prod = createTestEditor({ plugins: [testParagraph], doc: doc(p('ab')), selection: sel([0, 0], 2), dev: false })
    const chain = prod.chain().insertText('c')
    expect(chain.run()).toBe(true)
    expect(chain.run()).toBe(false)
    expect(stripIds(prod.getJSON())).toEqual(stripIds(doc(p('abc'))))
    const { ed } = setup()
    const devChain = ed.chain().insertText('c')
    devChain.run()
    expect(() => devChain.run()).toThrow(/already ran/)
    const can = ed.can().chain().insertText('d')
    expect(can.run()).toBe(true)
    expect(() => can.run()).toThrow(/already ran/)
  })

  it('calls the command factories at run(), not while chaining', () => {
    const log: string[] = []
    const probe = definePlugin({
      name: 'probe',
      commands: () => ({
        probe: (): Command => {
          log.push('factory')
          return () => {
            log.push('command')
            return true
          }
        },
      }),
    })
    const { ed } = setup(undefined, undefined, [probe])
    const chain = ed.chain().probe().probe()
    expect(log).toEqual([])
    chain.run()
    expect(log).toEqual(['factory', 'command', 'factory', 'command'])
  })

  it('reserves the command names chain, command and run', () => {
    for (const name of ['chain', 'command', 'run']) {
      const bad = definePlugin({ name: 'bad', commands: () => ({ [name]: (): Command => () => true }) })
      expect(() => createTestEditor({ plugins: [testParagraph, bad] })).toThrow(`Plugin "bad" declares the command "${name}"`)
    }
  })
})
