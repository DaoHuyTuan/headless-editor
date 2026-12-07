import { describe, expect, it, vi } from 'vitest'
import { createSelection, mainRange } from '../src/model/selection'
import { historyPlugin } from '../src/history'
import { clearHistory, definePlugin, findPathById, getNode, historyStepId, rewriteHistoryData, Transaction } from '../src/index'
import type { AnyPlugin } from '../src/plugin/types'
import type { Data, Doc, ElementNode, Node, Selection } from '../src/model/types'
import { createTestEditor, doc, el, sel, stripIds, txt } from '../src/testing/index'
import { testBold, testParagraph } from './fixtures'

interface HistoryState {
  undo: unknown[]
  redo: unknown[]
}

const p = (...children: (Node | string)[]): ElementNode =>
  el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))

function setup(content: Doc = doc(p('')), selection: Selection = sel([0, 0], 0)) {
  const clock = { t: 1000 }
  const ed = createTestEditor({
    plugins: [testParagraph, testBold, historyPlugin.configure({ now: () => clock.t })],
    history: false,
    doc: content,
    selection,
  })
  const type = (data: string) => ed.handleIntent({ inputType: 'insertText', data, range: null })
  const backspace = () => ed.handleIntent({ inputType: 'deleteContentBackward', data: null, range: null })
  const text = () => stripIds(ed.getJSON())
  const stacks = () => ed.getPluginState<HistoryState>('history')
  return { ed, clock, type, backspace, text, stacks }
}

describe('history plugin', () => {
  it('groups typing within groupDelay into one undo step', () => {
    const { ed, clock, type, text } = setup()
    type('a')
    clock.t += 100
    type('b')
    clock.t += 100
    type('c')
    expect(text()).toEqual(stripIds(doc(p('abc'))))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p(''))))
  })

  it('starts a new step after more than groupDelay', () => {
    const { ed, clock, type, text } = setup()
    type('a')
    clock.t += 600
    type('b')
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('a'))))
  })

  it('does not group inserts with deletes', () => {
    const { ed, type, backspace, text } = setup()
    type('a')
    type('b')
    backspace()
    expect(text()).toEqual(stripIds(doc(p('a'))))
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('ab'))))
  })

  it('a selection move between keystrokes starts a new step', () => {
    const { ed, type, text } = setup(doc(p('xy')), sel([0, 0], 2))
    type('a')
    const tr = ed.createTransaction()
    tr.setSelection(sel([0, 0], 0))
    ed.dispatch(tr)
    type('b')
    expect(text()).toEqual(stripIds(doc(p('bxya'))))
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('xya'))))
  })

  it('closing a group sets an explicit flag and keeps the entry time', () => {
    const { ed, type, stacks } = setup(doc(p('xy')), sel([0, 0], 2))
    type('a')
    const top = () => stacks().undo[0] as { time: number; closed: boolean }
    expect(top()).toMatchObject({ time: 1000, closed: false })
    const tr = ed.createTransaction()
    tr.setSelection(sel([0, 0], 0))
    ed.dispatch(tr)
    expect(top()).toMatchObject({ time: 1000, closed: true })
  })

  it('a selection-only tr that leaves the caret where typing put it keeps the group', () => {
    const { ed, type, text } = setup()
    type('a')
    const tr = ed.createTransaction()
    tr.setSelection(sel([0, 0], 1))
    ed.dispatch(tr)
    type('b')
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p(''))))
  })

  it('a cut does not merge with the Backspace before it', () => {
    const { ed, backspace, text } = setup(doc(p('abcd')), sel([0, 0], 4))
    backspace()
    const tr = ed.createTransaction()
    tr.setMeta('origin', 'input').setMeta('inputType', 'deleteByCut')
    tr.deleteRange({ anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 2 } })
    ed.dispatch(tr)
    expect(text()).toEqual(stripIds(doc(p('c'))))
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('abc'))))
  })

  it('a paste or a drop does not merge with the typing before it', () => {
    for (const inputType of ['insertFromPaste', 'insertFromDrop']) {
      const { ed, type, text } = setup()
      type('a')
      const tr = ed.createTransaction()
      tr.setMeta('origin', 'input').setMeta('inputType', inputType)
      tr.insertText('XY')
      ed.dispatch(tr)
      ed.commands.undo()
      expect(text()).toEqual(stripIds(doc(p('a'))))
    }
  })

  it('does not group non-input changes', () => {
    const { ed, text } = setup()
    ed.commands.insertText('a')
    ed.commands.insertText('b')
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('a'))))
  })

  it('undoes a step whose normalization deduped repeated marks (rule 6)', () => {
    const { ed, text } = setup(doc(p('ab')), sel([0, 0], 1))
    const bold = { type: 'bold', data: {} }
    const tr = ed.createTransaction()
    tr.meta.origin = 'command'
    // A raw op skips validation: the inserted text carries the same mark twice.
    tr.apply({ type: 'insert_node', path: [0, 1], node: { text: 'X', marks: [bold, bold] } })
    tr.setSelection(sel([0, 1], 1))
    ed.dispatch(tr)
    const after = text()
    expect(after).toEqual(stripIds(doc(p('ab', { text: 'X', marks: [bold] }))))
    expect(ed.state.selection).toEqual(sel([0, 1], 1))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(after)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
  })

  it('rule 6 keeps a caret inside the deduped text where it was', () => {
    const { ed } = setup(doc(p('ab')), sel([0, 0], 1))
    const bold = { type: 'bold', data: {} }
    const tr = ed.createTransaction()
    tr.apply({ type: 'insert_node', path: [0, 1], node: { text: 'XYZ', marks: [bold, bold] } })
    tr.setSelection(sel([0, 1], 2))
    ed.dispatch(tr)
    expect(ed.state.selection).toEqual(sel([0, 1], 2))
  })

  it('undo restores the caret', () => {
    const { ed, type } = setup(doc(p('xy')), sel([0, 0], 1))
    type('a')
    expect(ed.state.selection).toEqual(sel([0, 0], 2))
    ed.commands.undo()
    expect(ed.state.selection).toEqual(sel([0, 0], 1))
  })

  it('undoes a block split (normalization ops included)', () => {
    const { ed, text } = setup(doc(p('ab')), sel([0, 0], 1))
    ed.commands.splitBlock()
    expect(text()).toEqual(stripIds(doc(p('a'), p('b'))))
    const [entry] = (ed.getPluginState('history') as { undo: { ops: unknown[] }[] }).undo
    const seen: number[] = []
    ed.on('transaction', ({ tr }) => seen.push(tr.ops.filter((op) => op.type !== 'set_selection').length))
    ed.commands.undo()
    // Normalizing the undo tr is a no-op: it carries exactly the inverted ops.
    expect(seen).toEqual([entry!.ops.length])
    expect(text()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.state.selection).toEqual(sel([0, 0], 1))
  })

  it('redo re-applies and restores the selection after', () => {
    const { ed, type, text } = setup()
    type('a')
    type('b')
    ed.commands.undo()
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.state.selection).toEqual(sel([0, 0], 2))
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p(''))))
  })

  it('undo/redo return false when the stack is empty', () => {
    const { ed } = setup()
    expect(ed.commands.undo()).toBe(false)
    expect(ed.commands.redo()).toBe(false)
  })

  it('a new edit after undo clears redo', () => {
    const { ed, clock, type, text, stacks } = setup()
    type('a')
    ed.commands.undo()
    expect(stacks().redo).toHaveLength(1)
    clock.t += 1000
    type('b')
    expect(stacks().redo).toHaveLength(0)
    expect(ed.commands.redo()).toBe(false)
    expect(text()).toEqual(stripIds(doc(p('b'))))
  })

  it('typing right after undo does not merge into the remaining entry', () => {
    const { ed, clock, type, text } = setup()
    type('a')
    clock.t += 600
    type('b')
    ed.commands.undo()
    clock.t = 1100 // within groupDelay of the 'a' entry
    type('c')
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('a'))))
  })

  it('ignores selection-only and storedMarks-only transactions', () => {
    const { ed, type, stacks } = setup(doc(p('xy')), sel([0, 0], 0))
    type('a')
    ed.commands.undo()
    const tr = ed.createTransaction()
    tr.setSelection(sel([0, 0], 2))
    ed.dispatch(tr)
    ed.commands.toggleMark('bold')
    expect(stacks().undo).toHaveLength(0)
    expect(stacks().redo).toHaveLength(1)
  })

  it('a tr with addToHistory false and doc ops maps both stacks, dropping what it cannot rebase', () => {
    const { ed, clock, type, text, stacks } = setup()
    type('a')
    clock.t += 600
    type('b')
    ed.commands.undo()
    expect(stacks().undo).toHaveLength(1)
    expect(stacks().redo).toHaveLength(1)
    const tr = ed.createTransaction()
    tr.meta.addToHistory = false
    tr.insertText('z')
    ed.dispatch(tr)
    // Undo removes "a" before the "z"; redo inserted "b" exactly where "z" went: an ambiguous tie, dropped.
    expect(stacks().undo).toHaveLength(1)
    expect(stacks().redo).toHaveLength(0)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('z'))))
  })

  it('setContent empties the stacks', () => {
    const { ed, type, stacks } = setup()
    type('a')
    ed.setContent(doc(p('new')))
    expect(stacks().undo).toHaveLength(0)
  })

  it('runKeymap("Ctrl-z") undoes and Ctrl-y / Ctrl-Shift-z redo', () => {
    const { ed, type, text } = setup()
    type('a')
    expect(ed.runKeymap('Ctrl-z')).toBe(true)
    expect(text()).toEqual(stripIds(doc(p(''))))
    expect(ed.runKeymap('Ctrl-y')).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('a'))))
    ed.runKeymap('Ctrl-z')
    expect(ed.runKeymap('Ctrl-Shift-z')).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('a'))))
    expect(ed.runKeymap('Ctrl-y')).toBe(false)
  })

  it('the keymap and intents return false when the undo/redo dispatch is dropped', () => {
    const { ed, type, stacks } = setup()
    type('a')
    ed.destroy()
    expect(ed.runKeymap('Ctrl-z')).toBe(false)
    expect(ed.handleIntent({ inputType: 'historyUndo', data: null, range: null })).toBe(false)
    expect(stacks().undo).toHaveLength(1)
  })

  it('handles historyUndo / historyRedo intents', () => {
    const { ed, type, text } = setup()
    type('a')
    expect(ed.handleIntent({ inputType: 'historyUndo', data: null, range: null })).toBe(true)
    expect(text()).toEqual(stripIds(doc(p(''))))
    expect(ed.handleIntent({ inputType: 'historyRedo', data: null, range: null })).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('a'))))
  })

  it('is on by default with groupDelay 500 and reads options live', () => {
    const ed = createTestEditor({ plugins: [testParagraph], doc: doc(p('')), selection: sel([0, 0], 0) })
    let t = 0
    ed.setPluginOptions('history', { now: () => t })
    ed.handleIntent({ inputType: 'insertText', data: 'a', range: null })
    t = 500
    ed.handleIntent({ inputType: 'insertText', data: 'b', range: null })
    t = 1001
    ed.handleIntent({ inputType: 'insertText', data: 'c', range: null })
    expect(ed.getPluginState<HistoryState>('history').undo).toHaveLength(2)
    ed.setPluginOptions('history', { groupDelay: 10_000 })
    ed.handleIntent({ inputType: 'insertText', data: 'd', range: null })
    expect(ed.getPluginState<HistoryState>('history').undo).toHaveLength(2)
  })

  it('keeps at most `depth` undo steps, dropping the oldest', () => {
    const { ed, clock, type, text, stacks } = setup()
    ed.setPluginOptions('history', { depth: 3 })
    for (const ch of 'abcde') {
      clock.t += 1000
      type(ch)
    }
    expect(stacks().undo).toHaveLength(3)
    for (let i = 0; i < 3; i++) expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'))))
    expect(ed.commands.undo()).toBe(false)
    for (let i = 0; i < 3; i++) expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('abcde'))))
  })

  it('depth defaults to 100', () => {
    const { ed, clock, type, stacks } = setup()
    expect(ed.getPluginOptions<{ depth: number }>('history').depth).toBe(100)
    for (let i = 0; i < 105; i++) {
      clock.t += 1000
      type('a')
    }
    expect(stacks().undo).toHaveLength(100)
  })
})

describe('history rewrites data-only changes made outside history', () => {
  const img = definePlugin({ name: 'img', node: { kind: 'block', atom: true } })

  function imageSetup(content: Doc = doc(p('ab')), selection: Selection = sel([0, 0], 2)) {
    const ed = createTestEditor({
      plugins: [testParagraph, img, historyPlugin.configure({ now: () => 0 })],
      history: false,
      doc: content,
      selection,
    })
    const stacks = () => ed.getPluginState<HistoryState>('history')
    const insertImage = (data: Data): string => {
      const node = el('img', data)
      const tr = ed.createTransaction()
      tr.meta.origin = 'command'
      tr.insertBlockNode(node)
      ed.dispatch(tr)
      return node.id
    }
    const dataOf = (id: string): Data | null => {
      const path = findPathById(ed.state.doc, id)
      return path ? (getNode(ed.state.doc, path) as ElementNode).data : null
    }
    const setOutside = (id: string, partial: Data) => {
      const tr = ed.createTransaction()
      tr.meta.origin = 'plugin'
      tr.meta.addToHistory = false
      tr.setNodeData(findPathById(ed.state.doc, id)!, partial)
      ed.dispatch(tr)
    }
    const setInHistory = (id: string, partial: Data) => {
      expect(ed.commands.setNodeData(findPathById(ed.state.doc, id)!, partial)).toBe(true)
    }
    return { ed, stacks, insertImage, dataOf, setOutside, setInHistory }
  }

  it('a data-only addToHistory:false tr rewrites the stored payloads instead of clearing the stacks', () => {
    const { ed, stacks, insertImage, dataOf, setOutside } = imageSetup()
    const id = insertImage({ src: 'blob:1' })
    expect(stacks().undo).toHaveLength(1)
    setOutside(id, { src: 'https://x/1.png' })
    expect(stacks().undo).toHaveLength(1)
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png' })

    expect(ed.commands.undo()).toBe(true)
    expect(dataOf(id)).toBeNull()
    expect(ed.commands.redo()).toBe(true)
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png' })
    // Cycles stay op-consistent.
    ed.commands.undo()
    expect(dataOf(id)).toBeNull()
    ed.commands.redo()
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png' })
    expect(JSON.stringify(stacks())).not.toContain('blob:1')
  })

  it('rewriteHistoryData rewrites the redo stack while the image is undone', () => {
    const { ed, stacks, insertImage, dataOf } = imageSetup()
    const id = insertImage({ src: 'blob:1', alt: 'cat' })
    ed.commands.undo()
    expect(dataOf(id)).toBeNull()
    const before = ed.state.doc
    rewriteHistoryData(ed, id, { src: 'https://x/1.png' })
    expect(ed.state.doc).toBe(before)
    expect(stacks().undo).toHaveLength(0)
    expect(stacks().redo).toHaveLength(1)
    expect(ed.commands.redo()).toBe(true)
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png', alt: 'cat' })
    ed.commands.undo()
    expect(dataOf(id)).toBeNull()
    ed.commands.redo()
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png', alt: 'cat' })
  })

  it('rewriteHistoryData also rewrites the undo stack (image deleted by an undoable edit)', () => {
    const { ed, stacks, insertImage, dataOf } = imageSetup()
    const id = insertImage({ src: 'blob:1' })
    const tr = ed.createTransaction()
    tr.meta.origin = 'command'
    tr.removeNode(findPathById(ed.state.doc, id)!)
    ed.dispatch(tr)
    rewriteHistoryData(ed, id, { src: 'https://x/1.png' })
    expect(stacks().undo).toHaveLength(2)
    ed.commands.undo()
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png' })
    ed.commands.undo()
    expect(dataOf(id)).toBeNull()
    ed.commands.redo()
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png' })
  })

  it('a meta-only historyRewrite tr neither adds an entry nor clears the stacks', () => {
    const { ed, stacks, insertImage } = imageSetup()
    insertImage({ src: 'blob:1' })
    rewriteHistoryData(ed, 'no-such-id', { src: 'x' })
    expect(stacks().undo).toHaveLength(1)
    expect(stacks().redo).toHaveLength(0)
  })

  it('keeps undoable data edits on the same element, with the rewritten keys', () => {
    const { ed, insertImage, dataOf, setOutside, setInHistory } = imageSetup()
    const id = insertImage({ src: 'blob:1', alt: '' })
    setInHistory(id, { alt: 'cat' })
    setOutside(id, { src: 'https://x/1.png' })
    ed.commands.undo()
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png', alt: '' })
    ed.commands.undo()
    expect(dataOf(id)).toBeNull()
    ed.commands.redo()
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png', alt: '' })
    ed.commands.redo()
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png', alt: 'cat' })
  })

  it('rewriteHistoryData replays several redo entries to find its set_node_data ops', () => {
    const { ed, stacks, insertImage, dataOf, setInHistory } = imageSetup()
    const a = insertImage({ src: 'blob:a', alt: '' })
    setInHistory(a, { alt: 'one' })
    const b = insertImage({ src: 'blob:b', alt: '' })
    setInHistory(b, { alt: 'two' })
    for (let i = 0; i < 4; i++) expect(ed.commands.undo()).toBe(true)
    expect(stacks().redo).toHaveLength(4)
    rewriteHistoryData(ed, a, { src: 'https://x/a.png' })
    for (let i = 0; i < 4; i++) expect(ed.commands.redo()).toBe(true)
    expect(dataOf(a)).toEqual({ src: 'https://x/a.png', alt: 'one' })
    expect(dataOf(b)).toEqual({ src: 'blob:b', alt: 'two' })
    ed.commands.undo()
    ed.commands.undo()
    ed.commands.undo()
    expect(dataOf(a)).toEqual({ src: 'https://x/a.png', alt: '' })
  })

  it('leaves set_node_data ops on other elements alone', () => {
    const { ed, insertImage, dataOf, setOutside, setInHistory } = imageSetup()
    const a = insertImage({ src: 'blob:a' })
    const b = insertImage({ src: 'blob:b' })
    setInHistory(b, { src: 'blob:b2' })
    setOutside(a, { src: 'https://x/a.png' })
    ed.commands.undo()
    expect(dataOf(b)).toEqual({ src: 'blob:b' })
    expect(dataOf(a)).toEqual({ src: 'https://x/a.png' })
    ed.commands.redo()
    expect(dataOf(b)).toEqual({ src: 'blob:b2' })
  })

  it('a structural addToHistory:false tr drops the entries touching the removed node and maps the rest', () => {
    const { ed, stacks, insertImage, dataOf } = imageSetup()
    const id = insertImage({ src: 'blob:1' })
    const id2 = insertImage({ src: 'blob:2' })
    ed.commands.undo()
    expect(stacks().undo).toHaveLength(1)
    expect(stacks().redo).toHaveLength(1)
    const tr = ed.createTransaction()
    tr.meta.addToHistory = false
    tr.setNodeData(findPathById(ed.state.doc, id)!, { src: 'https://x/1.png' })
    tr.removeNode(findPathById(tr.doc, id)!)
    ed.dispatch(tr)
    // The undo entry removes image 1 (changed, then removed outside): dropped. Redo of image 2 is unrelated.
    expect(stacks().undo).toHaveLength(0)
    expect(stacks().redo).toHaveLength(1)
    expect(ed.commands.redo()).toBe(true)
    expect(dataOf(id2)).toEqual({ src: 'blob:2' })
    expect(dataOf(id)).toBeNull()
  })

  it('a mixed data+structural addToHistory:false tr rewrites the data and maps the rest', () => {
    const { ed, stacks, insertImage, dataOf } = imageSetup(doc(p('ab'), p('cd')))
    const id = insertImage({ src: 'blob:1' })
    expect(stacks().undo).toHaveLength(1)
    const tr = ed.createTransaction()
    tr.meta.origin = 'plugin'
    tr.meta.addToHistory = false
    tr.setNodeData(findPathById(ed.state.doc, id)!, { src: 'https://x/1.png' })
    tr.apply({ type: 'insert_text', path: [2, 0], offset: 2, text: '!' })
    ed.dispatch(tr)
    // The data change is rewritten into the entry instead of conflicting with its payload.
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(dataOf(id)).toBeNull()
    expect(ed.commands.redo()).toBe(true)
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png' })
    expect(JSON.stringify(stacks())).not.toContain('blob:1')
  })

  it('a mixed tr resolves each data change at its own point in the tr', () => {
    const { ed, insertImage, dataOf } = imageSetup()
    const id = insertImage({ src: 'blob:1' })
    const tr = ed.createTransaction()
    tr.meta.origin = 'plugin'
    tr.meta.addToHistory = false
    // A block inserted before the image first: the data change addresses the image at its new path.
    tr.apply({ type: 'insert_node', path: [0], node: p('new') })
    tr.setNodeData(findPathById(tr.doc, id)!, { src: 'https://x/1.png' })
    ed.dispatch(tr)
    expect(ed.commands.undo()).toBe(true)
    expect(dataOf(id)).toBeNull()
    expect(ed.commands.redo()).toBe(true)
    expect(dataOf(id)).toEqual({ src: 'https://x/1.png' })
  })
})

describe('rewriteHistoryData validates the data', () => {
  const strict = definePlugin({
    name: 'img',
    node: { kind: 'block', atom: true },
    data: {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: (v: unknown) =>
          typeof (v as { src?: unknown }).src === 'string'
            ? { value: v as { src: string } }
            : { issues: [{ message: 'src must be a string' }] },
      },
    },
  })

  function strictSetup(dev: boolean) {
    const ed = createTestEditor({
      plugins: [testParagraph, strict, historyPlugin.configure({ now: () => 0 })],
      history: false,
      dev,
      doc: doc(p('ab')),
      selection: sel([0, 0], 2),
    })
    const node = el('img', { src: 'blob:1' })
    const tr = ed.createTransaction()
    tr.meta.origin = 'command'
    tr.insertBlockNode(node)
    ed.dispatch(tr)
    ed.commands.undo()
    const stacks = () => ed.getPluginState<HistoryState>('history')
    return { ed, id: node.id, stacks }
  }

  it('throws in dev mode on data the stored copies would not accept', () => {
    const { ed, id, stacks } = strictSetup(true)
    const before = stacks()
    expect(() => rewriteHistoryData(ed, id, { src: 42 })).toThrow('src must be a string')
    expect(stacks()).toBe(before)
  })

  it('leaves the stacks alone outside dev mode', () => {
    const { ed, id, stacks } = strictSetup(false)
    const before = stacks()
    rewriteHistoryData(ed, id, { src: 42 })
    expect(stacks()).toBe(before)
    ed.commands.redo()
    expect(JSON.stringify(ed.getJSON())).toContain('blob:1')
  })

  it('accepts valid data', () => {
    const { ed, id } = strictSetup(true)
    rewriteHistoryData(ed, id, { src: 'https://x/1.png' })
    ed.commands.redo()
    expect(JSON.stringify(ed.getJSON())).toContain('https://x/1.png')
  })
})

describe('clearHistory', () => {
  it('empties both stacks without changing the doc or selection', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    ed.commands.splitBlock()
    type('b')
    ed.commands.undo()
    expect(stacks().undo.length).toBeGreaterThan(0)
    expect(stacks().redo.length).toBeGreaterThan(0)
    const before = text()
    const sel0 = ed.state.selection
    const metas: Record<string, unknown>[] = []
    ed.on('transaction', ({ tr }) => metas.push({ ...tr.meta }))
    clearHistory(ed)
    expect(stacks()).toEqual({ undo: [], redo: [] })
    expect(text()).toEqual(before)
    expect(ed.state.selection).toEqual(sel0)
    expect(metas).toEqual([{ origin: 'plugin', addToHistory: false, historyClear: true }])
    expect(ed.commands.undo()).toBe(false)
    expect(ed.commands.redo()).toBe(false)
  })

  it('a tr with historyClear set to something other than true leaves the stacks alone', () => {
    const { ed, type, stacks } = setup()
    type('a')
    const tr = ed.createTransaction()
    tr.setMeta('historyClear', 'yes')
    ed.dispatch(tr)
    expect(stacks().undo).toHaveLength(1)
  })
})

describe("a doc-changing tr with origin 'history' but no valid historyAction", () => {
  for (const action of [undefined, 'bogus']) {
    it(`clears the stacks (historyAction: ${String(action)}) instead of desyncing them`, () => {
      const { ed, type, text, stacks } = setup()
      type('a')
      ed.commands.undo()
      type('a')
      expect(stacks().undo).toHaveLength(1)
      const tr = ed.createTransaction()
      tr.meta.origin = 'history'
      if (action !== undefined) tr.meta.historyAction = action as never
      tr.apply({ type: 'insert_text', path: [0, 0], offset: 0, text: 'x' })
      ed.dispatch(tr)
      expect(text()).toEqual(stripIds(doc(p('xa'))))
      expect(stacks()).toEqual({ undo: [], redo: [] })
      expect(ed.commands.undo()).toBe(false)
      expect(text()).toEqual(stripIds(doc(p('xa'))))
    })
  }

  it('a selection-only one leaves the stacks alone', () => {
    const { ed, type, stacks } = setup()
    type('a')
    const tr = ed.createTransaction()
    tr.meta.origin = 'history'
    tr.setSelection(sel([0, 0], 0))
    ed.dispatch(tr)
    expect(stacks().undo).toHaveLength(1)
  })
})

describe('appendTransaction trs join the triggering history entry', () => {
  /** Uppercases the character before the caret after typed text. */
  const upper = definePlugin({
    name: 'upper',
    appendTransaction: (trs, _old, state) => {
      if (!trs.some((t) => t.meta.origin === 'input' && t.meta.inputType === 'insertText')) return null
      const cur = state.selection
      const s = cur && mainRange(cur)
      if (!s || s.anchor.offset === 0) return null
      const ch = (getNode(state.doc, s.anchor.path) as { text: string }).text[s.anchor.offset - 1]!
      if (ch === ch.toUpperCase()) return null
      const t = new Transaction(state, trs[0]!.registry)
      t.apply({ type: 'remove_text', path: s.anchor.path, offset: s.anchor.offset - 1, text: ch })
      t.apply({ type: 'insert_text', path: s.anchor.path, offset: s.anchor.offset - 1, text: ch.toUpperCase() })
      t.setSelection(cur)
      return t
    },
  })

  /** After every undo/redo, makes sure the first text starts with '>' (structural, fires on both). */
  const prefix = definePlugin({
    name: 'prefix',
    appendTransaction: (trs, _old, state) => {
      if (!trs.some((t) => t.meta.origin === 'history')) return null
      if ((getNode(state.doc, [0, 0]) as { text: string }).text.startsWith('>')) return null
      const t = new Transaction(state, trs[0]!.registry)
      t.apply({ type: 'insert_text', path: [0, 0], offset: 0, text: '>' })
      return t
    },
  })

  function appendSetup(extra: AnyPlugin[], content: Doc = doc(p('')), selection: Selection = sel([0, 0], 0)) {
    const clock = { t: 1000 }
    const ed = createTestEditor({
      plugins: [testParagraph, historyPlugin.configure({ now: () => clock.t }), ...extra],
      history: false,
      doc: content,
      selection,
    })
    const type = (data: string) => ed.handleIntent({ inputType: 'insertText', data, range: null })
    const text = () => (ed.state.doc.children[0]!.children![0] as { text: string }).text
    const stacks = () => ed.getPluginState<HistoryState>('history')
    return { ed, clock, type, text, stacks }
  }

  it('marks appended trs with appendedTo', () => {
    const { ed, type } = appendSetup([upper, prefix])
    const metas: Record<string, unknown>[] = []
    ed.on('transaction', ({ tr }) => metas.push({ ...tr.meta }))
    type('a')
    ed.commands.undo()
    expect(metas.map((m) => m.appendedTo)).toEqual([undefined, 'record', undefined, 'history'])
  })

  it('an appended tr joins the recorded entry: one undo, no intermediate state', () => {
    const { ed, type, text, stacks } = appendSetup([upper])
    type('a')
    expect(text()).toBe('A')
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toBe('')
    expect(ed.commands.undo()).toBe(false)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toBe('A')
    expect(ed.state.selection).toEqual(sel([0, 0], 1))
  })

  it('keeps grouping: typing within groupDelay after a joined append stays one step', () => {
    const { ed, clock, type, text, stacks } = appendSetup([upper])
    type('a')
    clock.t += 100
    type('b')
    expect(text()).toBe('AB')
    expect(stacks().undo).toHaveLength(1)
    clock.t += 600
    type('c')
    expect(stacks().undo).toHaveLength(2)
    ed.commands.undo()
    expect(text()).toBe('AB')
    ed.commands.undo()
    expect(text()).toBe('')
  })

  it('an append fired by undo does not clear the redo stack', () => {
    const { ed, type, text, stacks } = appendSetup([prefix])
    type('a')
    expect(text()).toBe('a')
    ed.commands.undo()
    expect(text()).toBe('>')
    expect(stacks().redo).toHaveLength(1)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toBe('>a')
  })

  it('undo/redo cycles stay op-consistent with an append on both undo and redo', () => {
    const { ed, type, text } = appendSetup([prefix])
    type('a')
    for (let i = 0; i < 3; i++) {
      expect(ed.commands.undo()).toBe(true)
      expect(text()).toBe('>')
      expect(ed.commands.redo()).toBe(true)
      expect(text()).toBe('>a')
    }
    expect(ed.commands.redo()).toBe(false)
  })

  it('keeps the neighbouring entries consistent across several undos and redos', () => {
    const { ed, clock, type, text, stacks } = appendSetup([prefix])
    type('a')
    clock.t += 1000
    type('b')
    expect(text()).toBe('ab')
    ed.commands.undo()
    expect(text()).toBe('>a')
    ed.commands.undo()
    expect(text()).toBe('>')
    expect(stacks().redo).toHaveLength(2)
    ed.commands.redo()
    expect(text()).toBe('>a')
    ed.commands.redo()
    expect(text()).toBe('>ab')
    ed.commands.undo()
    expect(text()).toBe('>a')
    ed.commands.undo()
    expect(text()).toBe('>')
    expect(ed.commands.undo()).toBe(false)
  })

  it('an appended tr with its own addToHistory:false stays outside history', () => {
    const outside = definePlugin({
      name: 'outside',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'input')) return null
        const t = new Transaction(state, trs[0]!.registry)
        t.meta.addToHistory = false
        t.apply({ type: 'insert_text', path: [0, 0], offset: 0, text: '>' })
        return t
      },
    })
    const { ed, type, text, stacks } = appendSetup([outside])
    type('a')
    expect(text()).toBe('>a')
    // Structural change made outside history: the typing entry is rebased past it.
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toBe('>')
  })

  it('appended trs inherit addToHistory:false from their root', () => {
    const always = definePlugin({
      name: 'always',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'command')) return null
        const t = new Transaction(state, trs[0]!.registry)
        t.apply({ type: 'insert_text', path: [0, 0], offset: 0, text: '>' })
        return t
      },
    })
    const { ed, text, stacks } = appendSetup([always])
    const metas: Record<string, unknown>[] = []
    ed.on('transaction', ({ tr }) => metas.push({ ...tr.meta }))
    const tr = ed.createTransaction()
    tr.meta.origin = 'command'
    tr.meta.addToHistory = false
    tr.apply({ type: 'insert_text', path: [0, 0], offset: 0, text: 'x' })
    ed.dispatch(tr)
    expect(text()).toBe('>x')
    expect(metas[1]).toMatchObject({ addToHistory: false })
    expect(metas[1]!.appendedTo).toBeUndefined()
    expect(stacks().undo).toHaveLength(0)
  })

  it('a structural append with its own addToHistory:false after an undo maps the stacks, not clears them', () => {
    const outside = definePlugin({
      name: 'outside',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'history')) return null
        const t = new Transaction(state, trs[0]!.registry)
        t.meta.addToHistory = false
        t.apply({ type: 'insert_node', path: [1], node: p('x') })
        return t
      },
    })
    const { ed, clock, type, text, stacks } = appendSetup([outside])
    type('a')
    clock.t += 1000
    type('b')
    ed.commands.undo()
    expect(text()).toBe('a')
    expect(ed.state.doc.children).toHaveLength(2)
    expect(stacks().undo).toHaveLength(1)
    expect(stacks().redo).toHaveLength(1)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toBe('ab')
  })

  it('an append that fires on every undo and redo does not grow the entries (inverse pairs cancel)', () => {
    /** Toggles a leading '!' after every undo/redo. */
    const toggle = definePlugin({
      name: 'toggle',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'history')) return null
        const t = new Transaction(state, trs[0]!.registry)
        if ((getNode(state.doc, [0, 0]) as { text: string }).text.startsWith('!'))
          t.apply({ type: 'remove_text', path: [0, 0], offset: 0, text: '!' })
        else t.apply({ type: 'insert_text', path: [0, 0], offset: 0, text: '!' })
        return t
      },
    })
    /** Rewrites a trailing '*' in place after every undo/redo (no net change, two ops). */
    const restamp = definePlugin({
      name: 'restamp',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'history')) return null
        const end = (getNode(state.doc, [0, 0]) as { text: string }).text.length
        const t = new Transaction(state, trs[0]!.registry)
        t.apply({ type: 'insert_text', path: [0, 0], offset: end, text: '*' })
        t.apply({ type: 'remove_text', path: [0, 0], offset: end, text: '*' })
        return t
      },
    })
    for (const plugin of [toggle, restamp]) {
      const { ed, type, text, stacks } = appendSetup([plugin])
      type('a')
      const sizes: number[] = []
      for (let i = 0; i < 8; i++) {
        expect(ed.commands.undo()).toBe(true)
        expect(text().replace('!', '')).toBe('')
        expect(ed.commands.redo()).toBe(true)
        expect(text().replace('!', '')).toBe('a')
        const all = [...stacks().undo, ...stacks().redo] as { ops: unknown[] }[]
        sizes.push(all.reduce((n, e) => n + e.ops.length, 0))
      }
      // Bounded: the last cycles are no bigger than the first ones.
      expect(Math.max(...sizes.slice(4))).toBeLessThanOrEqual(Math.max(...sizes.slice(0, 4)))
    }
  })
})

describe('history maps its stacks through structural changes made outside history', () => {
  const outside = (ed: ReturnType<typeof setup>['ed'], fn: (tr: Transaction) => void) => {
    const tr = ed.createTransaction()
    tr.meta.origin = 'plugin'
    tr.meta.addToHistory = false
    fn(tr)
    ed.dispatch(tr)
  }
  const moveCaret = (ed: ReturnType<typeof setup>['ed'], s: Selection) => {
    const tr = ed.createTransaction()
    tr.setSelection(s)
    ed.dispatch(tr)
  }

  it('keeps undo after an outside-history insert of an unrelated block', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    outside(ed, (tr) => tr.insertNode([0], p('x')))
    expect(text()).toEqual(stripIds(doc(p('x'), p('a'))))
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('x'), p(''))))
    expect(ed.state.selection).toEqual(sel([1, 0], 0))
  })

  it('keeps undo after an outside edit of a different block before the typed block', () => {
    const { ed, type, text } = setup(doc(p('one'), p('')), sel([1, 0], 0))
    type('a')
    outside(ed, (tr) => {
      tr.insertText('!', mainRange(sel([0, 0], 3)))
      tr.insertNode([1], p('mid'))
    })
    expect(text()).toEqual(stripIds(doc(p('one!'), p('mid'), p('a'))))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('one!'), p('mid'), p(''))))
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('one!'), p('mid'), p('a'))))
    expect(ed.state.selection).toEqual(sel([2, 0], 1))
  })

  it('an outside remove of the very block the entry touched drops that entry', () => {
    const { ed, type, text, stacks } = setup(doc(p(''), p('z')))
    type('a')
    outside(ed, (tr) => tr.removeNode([0]))
    expect(stacks().undo).toHaveLength(0)
    expect(ed.commands.undo()).toBe(false)
    expect(text()).toEqual(stripIds(doc(p('z'))))
  })

  it('drops only entries that touch a node removed outside history', () => {
    const { ed, clock, type, text, stacks } = setup(doc(p(''), p('')))
    type('a') // entry 1: paragraph 0
    clock.t += 600
    moveCaret(ed, sel([1, 0], 0))
    type('b') // entry 2: paragraph 1
    outside(ed, (tr) => tr.removeNode([0]))
    expect(text()).toEqual(stripIds(doc(p('b'))))
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p(''))))
    expect(ed.commands.undo()).toBe(false)
  })

  it('drops every entry below one that cannot be rebased, keeping the ones above', () => {
    const { ed, clock, type, text, stacks } = setup(doc(p(''), p('')))
    moveCaret(ed, sel([1, 0], 0))
    type('b') // entry 1: paragraph 1 (rebasable on its own)
    clock.t += 600
    moveCaret(ed, sel([0, 0], 0))
    type('a') // entry 2: paragraph 0 (removed below)
    clock.t += 600
    moveCaret(ed, sel([1, 0], 1))
    type('c') // entry 3: paragraph 1
    outside(ed, (tr) => tr.removeNode([0]))
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('b'))))
    expect(ed.commands.undo()).toBe(false)
  })

  it('maps the redo stack too: redo re-applies at the shifted position', () => {
    const { ed, clock, type, text, stacks } = setup()
    type('a')
    clock.t += 600
    type('b')
    ed.commands.undo()
    outside(ed, (tr) => tr.insertNode([0], p('x')))
    expect(stacks().redo).toHaveLength(1)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('x'), p('ab'))))
    expect(ed.state.selection).toEqual(sel([1, 0], 2))
    expect(ed.commands.undo()).toBe(true)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('x'), p(''))))
    expect(ed.commands.redo()).toBe(true)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('x'), p('ab'))))
  })

  it('drops a redo entry that touches a node removed outside history, keeping undo', () => {
    const { ed, clock, type, text, stacks } = setup(doc(p(''), p('')))
    type('a') // entry 1: paragraph 0
    clock.t += 600
    moveCaret(ed, sel([1, 0], 0))
    type('b') // entry 2: paragraph 1
    ed.commands.undo()
    outside(ed, (tr) => tr.removeNode([1]))
    expect(stacks().redo).toHaveLength(0)
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p(''))))
  })

  it('a move_node outside history still clears both stacks', () => {
    const { ed, type, stacks } = setup(doc(p(''), p('z')))
    type('a')
    outside(ed, (tr) => tr.apply({ type: 'move_node', path: [1], newPath: [0] }))
    expect(stacks().undo).toHaveLength(0)
    expect(stacks().redo).toHaveLength(0)
  })
})

describe('a rebased undo/redo that lands on a non-normalized doc', () => {
  function stepper(content: Doc) {
    const s = setup(content, sel([0, 0], 1))
    const step = (fn: (tr: Transaction) => void, outside = false) => {
      const tr = s.ed.createTransaction()
      if (outside) {
        tr.meta.origin = 'plugin'
        tr.meta.addToHistory = false
      }
      fn(tr)
      s.ed.dispatch(tr)
      s.clock.t += 600
    }
    return { ...s, step }
  }
  const bold = (t: string) => txt(t, 'bold')

  it('folds the normalization of an undo into the stacks (merge after undo, split back on redo)', () => {
    const { ed, text, step } = stepper(doc(p('a')))
    step((tr) => tr.insertNode([0, 1], bold('b')))
    step((tr) => tr.insertNode([0, 2], txt('c')), true)
    expect(text()).toEqual(stripIds(doc(p('a', bold('b'), 'c'))))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ac'))))
    expect(ed.commands.undo()).toBe(false)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('a', bold('b'), 'c'))))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ac'))))
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('a', bold('b'), 'c'))))
    expect(ed.commands.redo()).toBe(false)
  })

  it('keeps the entry below consistent with the merged text, never losing the outside text', () => {
    const { ed, text, step } = stepper(doc(p('a')))
    step((tr) => tr.insertNode([0, 1], bold('q')))
    step((tr) => tr.insertNode([0, 2], txt('b')))
    step((tr) => tr.insertNode([0, 3], bold('r')))
    step((tr) => tr.insertNode([0, 4], txt('c')), true)
    const steps = [
      doc(p('a', bold('q'), 'b', bold('r'), 'c')),
      doc(p('a', bold('q'), 'bc')),
      doc(p('a', bold('q'), 'c')),
      doc(p('ac')),
    ].map(stripIds)
    expect(text()).toEqual(steps[0])
    for (let i = 1; i < steps.length; i++) {
      expect(ed.commands.undo()).toBe(true)
      expect(text()).toEqual(steps[i])
    }
    expect(ed.commands.undo()).toBe(false)
    for (let i = steps.length - 2; i >= 0; i--) {
      expect(ed.commands.redo()).toBe(true)
      expect(text()).toEqual(steps[i])
    }
    expect(ed.commands.redo()).toBe(false)
  })

  it('folds the normalization of a redo (k undone steps, an outside tr, redo all, then full cycles)', () => {
    const { ed, text, step, stacks } = stepper(doc(p('a', bold('x'))))
    step((tr) => tr.insertNode([1], p('q')))
    step((tr) => tr.removeNode([0, 1]))
    expect(text()).toEqual(stripIds(doc(p('a'), p('q'))))
    expect(ed.commands.undo()).toBe(true)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('a', bold('x')))))
    step((tr) => tr.insertNode([0, 2], txt('c')), true)
    const states = [
      doc(p('a', bold('x'), 'c')),
      doc(p('a', bold('x'), 'c'), p('q')),
      // The rebased remove of *x* leaves "a" and "c" adjacent: normalization merges them.
      doc(p('ac'), p('q')),
    ].map(stripIds)
    expect(text()).toEqual(states[0])
    const redoAll = () => {
      for (let i = 1; i < states.length; i++) {
        expect(ed.commands.redo()).toBe(true)
        expect(text()).toEqual(states[i])
      }
      expect(ed.commands.redo()).toBe(false)
    }
    const undoAll = () => {
      for (let i = states.length - 2; i >= 0; i--) {
        expect(ed.commands.undo()).toBe(true)
        expect(text()).toEqual(states[i])
      }
      expect(ed.commands.undo()).toBe(false)
    }
    redoAll()
    // The merge was folded into the redone entry: it is longer than its two recorded ops.
    const top = stacks().undo[stacks().undo.length - 1] as { ops: unknown[] }
    expect(top.ops.length).toBeGreaterThan(1)
    for (let c = 0; c < 2; c++) {
      undoAll()
      redoAll()
    }
  })

  it('typing right after an outside structural tr starts a new step', () => {
    const { ed, type, text } = setup()
    type('a')
    const tr = ed.createTransaction()
    tr.meta.addToHistory = false
    tr.insertNode([0], p('x'))
    ed.dispatch(tr)
    type('b') // same clock: would group with "a" without the break
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('x'), p('a'))))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('x'), p(''))))
  })
})

describe('history fuzz: user steps, an outside structural tr, then undo all and redo all', () => {
  function rng(seed: number) {
    return () => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('never throws, never loses the outside text, and redo all restores the doc', () => {
    let totalUndos = 0
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed)
      const int = (n: number) => Math.floor(r() * n)
      const { ed, clock } = setup(doc(p('abc', txt('de', 'bold')), p('fgh')), sel([0, 0], 0))
      const texts = () => {
        const out: [number[], number][] = []
        ed.state.doc.children.forEach((b, i) =>
          (b.children ?? []).forEach((t, j) => out.push([[i, j], (t as { text: string }).text.length])),
        )
        return out
      }
      const caret = () => {
        const all = texts()
        const [path, len] = all[int(all.length)]!
        return { path, offset: int(len + 1), len }
      }
      const moveTo = (s: Selection) => {
        const tr = ed.createTransaction()
        tr.setSelection(s)
        ed.dispatch(tr)
      }
      const steps = 2 + int(3)
      for (let i = 0; i < steps; i++) {
        const c = caret()
        moveTo(sel(c.path, c.offset))
        const kind = int(4)
        if (kind === 0) ed.handleIntent({ inputType: 'insertText', data: 'k', range: null })
        else if (kind === 1) ed.handleIntent({ inputType: 'deleteContentBackward', data: null, range: null })
        else if (kind === 2) ed.handleIntent({ inputType: 'insertParagraph', data: null, range: null })
        else if (c.len > 0) {
          const s = int(c.len)
          moveTo(sel(c.path, s, c.path, s + 1 + int(c.len - s)))
          ed.commands.toggleMark('bold')
        }
        clock.t += 600
      }
      const tr = ed.createTransaction()
      tr.meta.origin = 'plugin'
      tr.meta.addToHistory = false
      const blocks = ed.state.doc.children.length
      const kind = int(3)
      if (kind === 0) tr.insertNode([int(blocks + 1)], p('OUT'))
      else if (kind === 1) {
        const b = int(blocks)
        tr.insertNode([b, int(ed.state.doc.children[b]!.children!.length + 1)], r() < 0.5 ? txt('OUT') : txt('OUT', 'bold'))
      } else {
        const c = caret()
        tr.apply({ type: 'insert_text', path: c.path, offset: c.offset, text: 'OUT' })
      }
      ed.dispatch(tr)
      const after = ed.getJSON()
      const all = () =>
        ed.state.doc.children.map((b) => (b.children ?? []).map((t) => (t as { text: string }).text).join('')).join('|')
      const msg = `seed ${seed}`
      expect(all(), msg).toContain('OUT')
      let undos = 0
      while (undos < 20 && ed.commands.undo()) {
        undos++
        expect(all(), msg).toContain('OUT')
      }
      let redos = 0
      while (redos < 20 && ed.commands.redo()) {
        redos++
        expect(all(), msg).toContain('OUT')
      }
      expect(redos, msg).toBe(undos)
      expect(ed.getJSON(), msg).toEqual(after)
      totalUndos += undos
    }
    expect(totalUndos).toBeGreaterThan(300)
  })
})

describe('history keeps full selections (several ranges)', () => {
  const caret = (path: number[], offset: number) => ({ anchor: { path, offset }, focus: { path, offset } })
  const carets = (main: number, ...points: [number[], number][]): Selection =>
    createSelection(points.map(([path, offset]) => caret(path, offset)), main)
  const moveTo = (ed: ReturnType<typeof setup>['ed'], s: Selection) => {
    const tr = ed.createTransaction()
    tr.setSelection(s)
    ed.dispatch(tr)
  }
  const outside = (ed: ReturnType<typeof setup>['ed'], fn: (tr: Transaction) => void) => {
    const tr = ed.createTransaction()
    tr.meta.origin = 'plugin'
    tr.meta.addToHistory = false
    fn(tr)
    ed.dispatch(tr)
  }

  it('undo restores every range and main after a two-caret edit', () => {
    const before = carets(1, [[0, 0], 1], [[1, 0], 1])
    const { ed, type, text } = setup(doc(p('ab'), p('cd')), before)
    type('x')
    expect(text()).toEqual(stripIds(doc(p('axb'), p('cxd'))))
    moveTo(ed, sel([0, 0], 0))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'), p('cd'))))
    expect(ed.state.selection).toEqual(before)
  })

  it('redo restores the after-selection', () => {
    const { ed, type, text } = setup(doc(p('ab'), p('cd')), carets(1, [[0, 0], 1], [[1, 0], 1]))
    type('x')
    const after = ed.state.selection
    expect(after).toEqual(carets(1, [[0, 0], 2], [[1, 0], 2]))
    expect(ed.commands.undo()).toBe(true)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('axb'), p('cxd'))))
    expect(ed.state.selection).toEqual(after)
  })

  it('typing at two carets within groupDelay groups into one step', () => {
    const before = carets(0, [[0, 0], 1], [[1, 0], 1])
    const { ed, clock, type, text, stacks } = setup(doc(p('ab'), p('cd')), before)
    type('x')
    clock.t += 100
    type('y')
    expect(text()).toEqual(stripIds(doc(p('axyb'), p('cxyd'))))
    expect(stacks().undo).toHaveLength(1)
    const after = ed.state.selection
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'), p('cd'))))
    expect(ed.state.selection).toEqual(before)
    expect(ed.commands.undo()).toBe(false)
    expect(ed.commands.redo()).toBe(true)
    expect(ed.state.selection).toEqual(after)
  })

  it('rebase maps every range through an outside insert', () => {
    const { ed, type, text } = setup(doc(p('ab'), p('cd')), carets(1, [[0, 0], 1], [[1, 0], 1]))
    type('x')
    outside(ed, (tr) => {
      tr.insertText('!', mainRange(sel([0, 0], 0)))
      tr.insertNode([0], p('top'))
    })
    expect(text()).toEqual(stripIds(doc(p('top'), p('!axb'), p('cxd'))))
    moveTo(ed, sel([0, 0], 0))
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('top'), p('!ab'), p('cd'))))
    expect(ed.state.selection).toEqual(carets(1, [[1, 0], 2], [[2, 0], 1]))
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('top'), p('!axb'), p('cxd'))))
    expect(ed.state.selection).toEqual(carets(1, [[1, 0], 3], [[2, 0], 2]))
  })

  it('rebase drops an entry when one range cannot map', () => {
    // The entry's own op (a block inserted at the top) rebases fine over the removal; only the
    // second caret's block is gone, so its selections can't be restored.
    const make = () => {
      const s = setup(doc(p('ab'), p('cd'), p('ef')), carets(0, [[0, 0], 1], [[1, 0], 1]))
      const tr = s.ed.createTransaction()
      tr.insertNode([0], p('new'))
      s.ed.dispatch(tr)
      expect(s.ed.state.selection).toEqual(carets(0, [[1, 0], 1], [[2, 0], 1]))
      expect(s.stacks().undo).toHaveLength(1)
      return s
    }
    const dropped = make()
    outside(dropped.ed, (tr) => tr.removeNode([2]))
    expect(dropped.stacks().undo).toHaveLength(0)
    expect(dropped.ed.commands.undo()).toBe(false)
    // Control: removing a block no range is in keeps the entry.
    const kept = make()
    outside(kept.ed, (tr) => tr.removeNode([3]))
    expect(kept.stacks().undo).toHaveLength(1)
    expect(kept.ed.commands.undo()).toBe(true)
    expect(kept.text()).toEqual(stripIds(doc(p('ab'), p('cd'))))
    expect(kept.ed.state.selection).toEqual(carets(0, [[0, 0], 1], [[1, 0], 1]))
  })

  it('normalization folded into the stacks keeps the full selection', () => {
    const start = carets(1, [[0, 0], 1], [[1, 0], 1])
    const { ed, clock, text } = setup(doc(p('a'), p('z')), start)
    const step = (fn: (tr: Transaction) => void, out = false) => {
      if (out) outside(ed, fn)
      else {
        const tr = ed.createTransaction()
        fn(tr)
        ed.dispatch(tr)
      }
      clock.t += 600
    }
    step((tr) => tr.insertNode([0, 1], txt('b', 'bold')))
    step((tr) => tr.insertNode([0, 2], txt('c')), true)
    expect(text()).toEqual(stripIds(doc(p('a', txt('b', 'bold'), 'c'), p('z'))))
    const top = ed.state.selection
    expect(top!.ranges).toHaveLength(2)
    for (let c = 0; c < 2; c++) {
      // The undo lands on "a" + "c": the merge is folded into the stacks.
      expect(ed.commands.undo()).toBe(true)
      expect(text()).toEqual(stripIds(doc(p('ac'), p('z'))))
      expect(ed.state.selection).toEqual(start)
      expect(ed.commands.redo()).toBe(true)
      expect(text()).toEqual(stripIds(doc(p('a', txt('b', 'bold'), 'c'), p('z'))))
      expect(ed.state.selection).toEqual(top)
    }
  })

  it('normalization folded into a redone entry keeps the full selection', () => {
    const start = carets(1, [[0, 0], 1], [[1, 0], 1])
    const { ed, clock, text } = setup(doc(p('a', txt('x', 'bold')), p('z')), start)
    const step = (fn: (tr: Transaction) => void, out = false) => {
      if (out) outside(ed, fn)
      else {
        const tr = ed.createTransaction()
        fn(tr)
        ed.dispatch(tr)
      }
      clock.t += 600
    }
    step((tr) => tr.insertNode([1], p('q')))
    step((tr) => tr.removeNode([0, 1]))
    expect(ed.commands.undo()).toBe(true)
    expect(ed.commands.undo()).toBe(true)
    step((tr) => tr.insertNode([0, 2], txt('c')), true)
    const redoAll = () => {
      expect(ed.commands.redo()).toBe(true)
      expect(ed.commands.redo()).toBe(true)
      expect(ed.commands.redo()).toBe(false)
      // The rebased remove of *x* leaves "a" and "c" adjacent: the merge is folded into the entry.
      expect(text()).toEqual(stripIds(doc(p('ac'), p('q'), p('z'))))
    }
    redoAll()
    const end = ed.state.selection
    expect(end!.ranges).toHaveLength(2)
    for (let c = 0; c < 2; c++) {
      expect(ed.commands.undo()).toBe(true)
      expect(ed.commands.undo()).toBe(true)
      expect(ed.state.selection).toEqual(start)
      redoAll()
      expect(ed.state.selection).toEqual(end)
    }
  })
})

describe('history fuzz: several carets, then undo all and redo all', () => {
  function rng(seed: number) {
    return () => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('restores the exact doc and selection at every step', () => {
    let multiEntries = 0
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed)
      const int = (n: number) => Math.floor(r() * n)
      const { ed, clock, stacks } = setup(doc(p('abc', txt('de', 'bold')), p('fgh'), p('ij')), sel([0, 0], 0))
      const texts = () => {
        const out: [number[], number][] = []
        ed.state.doc.children.forEach((b, i) =>
          (b.children ?? []).forEach((t, j) => out.push([[i, j], (t as { text: string }).text.length])),
        )
        return out
      }
      // Two or three random carets (or ranges inside one text, for marks); touching ones merge.
      const ranges = (wide: boolean) => {
        const all = texts()
        return Array.from({ length: 2 + int(2) }, () => {
          const [path, len] = all[int(all.length)]!
          const a = int(len + 1)
          const b = wide && a < len ? a + 1 + int(len - a) : a
          return { anchor: { path, offset: a }, focus: { path, offset: b } }
        })
      }
      const moveTo = (s: Selection) => {
        const tr = ed.createTransaction()
        tr.setSelection(s)
        ed.dispatch(tr)
      }
      type State = { doc: Doc; selection: Selection | null }
      const snap = (): State => ({ doc: ed.getJSON(), selection: ed.state.selection })
      const recorded: { before: State; after: State }[] = []
      const steps = 2 + int(4)
      for (let i = 0; i < steps; i++) {
        const kind = int(5)
        const rs = ranges(kind === 4)
        moveTo(createSelection(rs, int(rs.length)))
        const before = snap()
        const n = stacks().undo.length
        if (kind === 0) ed.handleIntent({ inputType: 'insertText', data: 'k', range: null })
        else if (kind === 1) ed.handleIntent({ inputType: 'deleteContentBackward', data: null, range: null })
        else if (kind === 2) ed.handleIntent({ inputType: 'deleteContentForward', data: null, range: null })
        else if (kind === 3) ed.handleIntent({ inputType: 'insertParagraph', data: null, range: null })
        else ed.commands.toggleMark('bold')
        clock.t += 600
        if (stacks().undo.length > n) {
          recorded.push({ before, after: snap() })
          if (before.selection!.ranges.length > 1) multiEntries++
        }
      }
      const msg = `seed ${seed}`
      expect(stacks().undo, msg).toHaveLength(recorded.length)
      for (let i = recorded.length - 1; i >= 0; i--) {
        expect(ed.commands.undo(), msg).toBe(true)
        expect(snap(), `${msg} undo ${i}`).toEqual(recorded[i]!.before)
      }
      expect(ed.commands.undo(), msg).toBe(false)
      for (let i = 0; i < recorded.length; i++) {
        expect(ed.commands.redo(), msg).toBe(true)
        expect(snap(), `${msg} redo ${i}`).toEqual(recorded[i]!.after)
      }
      expect(ed.commands.redo(), msg).toBe(false)
    }
    expect(multiEntries).toBeGreaterThan(500)
  })
})

describe('history: appends and vetoes (coverage)', () => {
  function chainSetup(extra: AnyPlugin[], content: Doc = doc(p('')), selection: Selection = sel([0, 0], 0)) {
    const ed = createTestEditor({
      plugins: [testParagraph, historyPlugin.configure({ now: () => 0 }), ...extra],
      history: false,
      doc: content,
      selection,
    })
    const type = (data: string) => ed.handleIntent({ inputType: 'insertText', data, range: null })
    const text = () => (ed.state.doc.children[0]!.children![0] as { text: string }).text
    const stacks = () => ed.getPluginState<HistoryState>('history')
    return { ed, type, text, stacks }
  }

  /** Appends `ch` at the end of the first text when one of `trs` matches `when`; tags its tr with `tag`. */
  const appender = (name: string, ch: string, when: (t: Transaction) => boolean) =>
    definePlugin({
      name,
      appendTransaction: (trs, _old, state) => {
        if (!trs.some(when)) return null
        const end = (getNode(state.doc, [0, 0]) as { text: string }).text.length
        const t = new Transaction(state, trs[0]!.registry)
        t.setMeta('tag', name)
        t.apply({ type: 'insert_text', path: [0, 0], offset: end, text: ch })
        return t
      },
    })

  it('three levels of appends (each fired by the one before) join one step', () => {
    const a = appender('a', '1', (t) => t.meta.origin === 'input')
    const b = appender('b', '2', (t) => t.meta.tag === 'a')
    const c = appender('c', '3', (t) => t.meta.tag === 'b')
    const { ed, type, text, stacks } = chainSetup([a, b, c])
    type('x')
    expect(text()).toBe('x123')
    expect(stacks().undo).toHaveLength(1)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toBe('')
    expect(ed.commands.undo()).toBe(false)
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toBe('x123')
  })

  it('a selection-only append is the selection redo restores', () => {
    const home = definePlugin({
      name: 'home',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'input')) return null
        const t = new Transaction(state, trs[0]!.registry)
        t.setSelection(sel([0, 0], 0))
        return t
      },
    })
    const { ed, type, text, stacks } = chainSetup([home], doc(p('ab')), sel([0, 0], 2))
    type('x')
    expect(text()).toBe('abx')
    expect(ed.state.selection).toEqual(sel([0, 0], 0))
    expect(stacks().undo).toHaveLength(1)
    ed.commands.undo()
    expect(text()).toBe('ab')
    expect(ed.state.selection).toEqual(sel([0, 0], 2))
    ed.commands.redo()
    expect(text()).toBe('abx')
    expect(ed.state.selection).toEqual(sel([0, 0], 0))
  })

  it('a data-only append fired by undo and redo keeps the cycles consistent', () => {
    const box = definePlugin({ name: 'box', node: { kind: 'block', atom: true } })
    /** Counts history actions in the box's data. */
    const counter = definePlugin({
      name: 'counter',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'history')) return null
        const node = getNode(state.doc, [1]) as ElementNode
        const t = new Transaction(state, trs[0]!.registry)
        t.setNodeData([1], { n: (node.data.n as number) + 1 })
        return t
      },
    })
    const { ed, type, text, stacks } = chainSetup([box, counter], doc(p(''), el('box', { n: 0 })))
    type('x')
    const n = () => (getNode(ed.state.doc, [1]) as ElementNode).data.n as number
    const sizes: number[] = []
    let last = n()
    for (let i = 0; i < 8; i++) {
      expect(ed.commands.undo()).toBe(true)
      expect(text()).toBe('')
      expect(n()).toBeGreaterThan(last)
      last = n()
      expect(stacks().undo).toHaveLength(0)
      expect(stacks().redo).toHaveLength(1)
      expect(ed.commands.redo()).toBe(true)
      expect(text()).toBe('x')
      expect(n()).toBeGreaterThan(0)
      last = n()
      expect(stacks().undo).toHaveLength(1)
      expect(stacks().redo).toHaveLength(0)
      sizes.push((stacks().undo as { ops: unknown[] }[])[0]!.ops.length)
    }
    // Back-to-back data changes of the box merge: the entry does not grow with the cycles.
    expect(Math.max(...sizes.slice(4))).toBeLessThanOrEqual(Math.max(...sizes.slice(0, 4)))
  })

  it('an undo vetoed by filterTransaction applies nothing and returns false', () => {
    const veto = definePlugin({ name: 'veto', filterTransaction: (tr) => tr.meta.origin !== 'history' })
    const { ed, type, text, stacks } = chainSetup([veto])
    type('a')
    const before = stacks()
    expect(ed.commands.undo()).toBe(false)
    expect(ed.runKeymap('Ctrl-z')).toBe(false)
    expect(text()).toBe('a')
    expect(stacks()).toBe(before)
  })
})

describe('editor.joinHistory', () => {
  const steps = (s: HistoryState) => s.undo.length

  it('joins the trs dispatched inside fn to the step on top', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    const id = historyStepId(ed)
    expect(id).not.toBeNull()
    const result = ed.joinHistory(() => {
      ed.commands.insertText('b')
      ed.commands.splitBlock()
      return 'done'
    })
    expect(result).toBe('done')
    expect(steps(stacks())).toBe(1)
    expect(historyStepId(ed)).toBe(id)
    expect(ed.commands.undo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p(''))))
    expect(ed.state.selection).toEqual(sel([0, 0], 0))
    expect(ed.commands.redo()).toBe(true)
    expect(text()).toEqual(stripIds(doc(p('ab'), p(''))))
  })

  it('with empty stacks, records one step for everything fn dispatches', () => {
    const { ed, text, stacks } = setup()
    ed.joinHistory(() => {
      ed.commands.insertText('a')
      ed.commands.insertText('b')
    })
    expect(steps(stacks())).toBe(1)
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p(''))))
  })

  it('closes the joined step: typing right after is a step of its own', () => {
    const { ed, type, text } = setup()
    type('a')
    ed.joinHistory(() => ed.commands.insertText('b'))
    type('c')
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('ab'))))
  })

  it('clears the redo stack, like any new edit', () => {
    const { ed, type, stacks } = setup()
    type('a')
    ed.commands.insertText('b')
    ed.commands.undo()
    expect(stacks().redo).toHaveLength(1)
    ed.joinHistory(() => ed.commands.insertText('c'))
    expect(stacks().redo).toHaveLength(0)
    expect(steps(stacks())).toBe(1)
  })

  it('restores the depth when fn throws: later trs record normally', () => {
    const { ed, type, stacks } = setup()
    type('a')
    expect(() =>
      ed.joinHistory(() => {
        ed.commands.insertText('b')
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(steps(stacks())).toBe(1)
    ed.commands.insertText('c')
    expect(steps(stacks())).toBe(2)
  })

  it('a dispatch made later through a reference captured inside fn records its own step', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    let later = (): boolean => false
    ed.joinHistory(() => {
      ed.commands.insertText('b')
      later = () => ed.commands.insertText('c')
    })
    expect(later()).toBe(true)
    expect(steps(stacks())).toBe(2)
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('ab'))))
  })

  it("never marks undo/redo trs, trs kept out of history or selection-only trs", () => {
    const { ed, type, stacks } = setup(doc(p('xy')), sel([0, 0], 2))
    type('a')
    ed.commands.insertText('b')
    const seen: Transaction[] = []
    ed.on('transaction', (e) => seen.push(e.tr))
    ed.joinHistory(() => {
      ed.commands.undo()
      const outside = ed.createTransaction()
      outside.insertText('!', { anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 0 } })
      outside.meta.addToHistory = false
      ed.dispatch(outside)
      const move = ed.createTransaction()
      move.setSelection(sel([0, 0], 0))
      ed.dispatch(move)
    })
    expect(seen).toHaveLength(3)
    for (const t of seen) expect('historyJoin' in t.meta).toBe(false)
    expect(steps(stacks())).toBe(1)
    expect(stacks().redo).toHaveLength(1)
  })

  it('appended trs of a joined tr join the step too', () => {
    const bang = definePlugin({
      name: 'bang',
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.meta.origin === 'command')) return null
        const t = new Transaction(state, trs[0]!.registry)
        t.insertText('!', mainRange(state.selection!))
        return t
      },
    })
    const clock = { t: 1000 }
    const ed = createTestEditor({
      plugins: [testParagraph, historyPlugin.configure({ now: () => clock.t }), bang],
      history: false,
      doc: doc(p('')),
      selection: sel([0, 0], 0),
    })
    ed.handleIntent({ inputType: 'insertText', data: 'a', range: null })
    ed.joinHistory(() => ed.commands.insertText('b'))
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p('ab!'))))
    expect(ed.getPluginState<HistoryState>('history').undo).toHaveLength(1)
    ed.commands.undo()
    expect(stripIds(ed.getJSON())).toEqual(stripIds(doc(p(''))))
  })

  it('a tr that comes after another step landed on top records its own step', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    ed.commands.insertText('b')
    // Inside fn: the undo puts another step on top, so the next tr does not join the one it named.
    ed.joinHistory(() => {
      ed.commands.undo()
      ed.commands.insertText('c')
      ed.commands.insertText('d')
    })
    expect(steps(stacks())).toBe(2)
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('a'))))
  })

  it('meta.historyJoin by hand: joins while the named step is on top, else records its own', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    const first = historyStepId(ed)
    const join = (s: string, id: number | null) => {
      const tr = ed.createTransaction()
      tr.insertText(s)
      tr.meta.historyJoin = id
      ed.dispatch(tr)
    }
    join('b', first)
    expect(steps(stacks())).toBe(1)
    ed.commands.insertText('c')
    expect(steps(stacks())).toBe(2)
    join('d', first)
    expect(steps(stacks())).toBe(3)
    join('e', null)
    expect(steps(stacks())).toBe(4)
    ed.commands.undo()
    ed.commands.undo()
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('ab'))))
  })

  it('nested calls share the outer target', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    ed.joinHistory(() => {
      ed.commands.insertText('b')
      ed.joinHistory(() => ed.commands.insertText('c'))
      ed.commands.insertText('d')
    })
    expect(steps(stacks())).toBe(1)
    expect(text()).toEqual(stripIds(doc(p('abcd'))))
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p(''))))
  })

  it('a chain inside joinHistory joins as one tr', () => {
    const { ed, type, text, stacks } = setup()
    type('a')
    ed.joinHistory(() => ed.chain().insertText('b').splitBlock().run())
    expect(steps(stacks())).toBe(1)
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p(''))))
  })

  it('keeps step ids through undo and redo', () => {
    const { ed, type } = setup()
    type('a')
    const id = historyStepId(ed)
    ed.commands.undo()
    expect(historyStepId(ed)).toBeNull()
    ed.commands.redo()
    expect(historyStepId(ed)).toBe(id)
  })
})

describe('editor.joinHistory: review fixes', () => {
  it('a step id survives a rebase by an addToHistory:false tr: historyJoin still joins it', () => {
    const { ed, type, text, stacks } = setup(doc(p('xy')), sel([0, 0], 2))
    type('a')
    const id = historyStepId(ed)
    const outside = ed.createTransaction()
    outside.insertText('!', { anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 0 } })
    outside.meta.addToHistory = false
    ed.dispatch(outside)
    expect(historyStepId(ed)).toBe(id)
    const tr = ed.createTransaction()
    tr.insertText('b')
    tr.meta.historyJoin = id
    ed.dispatch(tr)
    expect(stacks().undo).toHaveLength(1)
    ed.commands.undo()
    expect(text()).toEqual(stripIds(doc(p('!xy'))))
  })

  it('warns in dev when fn returns a promise', () => {
    const { ed } = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      void ed.joinHistory(async () => {})
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]![0])).toMatch(/first await/)
      ed.joinHistory(() => 1)
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  })
})
