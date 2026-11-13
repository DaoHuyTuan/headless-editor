// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '../src/editor'
import type { DeepReadonly, Doc, ElementNode, Node } from '../src/model/types'
import { applyOp } from '../src/ops/apply'
import { invertOp } from '../src/ops/invert'
import { normalize } from '../src/normalize'
import { definePlugin } from '../src/plugin/define'
import { Registry } from '../src/plugin/registry'
import type { AnyPlugin, PluginContext } from '../src/plugin/types'
import { isValidDoc } from '../src/schema/validate'
import { createTestEditor, doc, el, sel, stripIds, txt } from '../src/testing/index'
import { Transaction } from '../src/transaction/transaction'
import { nested } from './fixtures'

const p = (...children: (Node | string)[]): ElementNode =>
  el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))

// A toggle (`<details>`): a summary then a body, both only allowed there.
const toggle = definePlugin({
  name: 'toggle',
  node: { kind: 'block', content: 'toggleSummary toggleBody' },
  parseHTML: [{ tag: 'details' }],
  renderHTML: () => ['details', 0],
})
const toggleSummary = definePlugin({
  name: 'toggleSummary',
  node: { kind: 'block', content: 'inline', group: [] },
  parseHTML: [{ tag: 'summary' }],
  renderHTML: () => ['summary', 0],
})
const toggleBody = definePlugin({
  name: 'toggleBody',
  node: { kind: 'block', content: 'block+', group: [] },
  renderHTML: () => ['div', 0],
})
// The same shape under other names: `content: 'head body'`.
const card = definePlugin({ name: 'card', node: { kind: 'block', content: 'head body' } })
const head = definePlugin({ name: 'head', node: { kind: 'block', content: 'inline', group: [] } })
const body = definePlugin({ name: 'body', node: { kind: 'block', content: 'block+', group: [] } })
// Exactly one head.
const solo = definePlugin({ name: 'solo', node: { kind: 'block', content: 'head' } })
// An isolating box holding exactly one paragraph: two pasted paragraphs fit nowhere in it.
const box = definePlugin({ name: 'box', node: { kind: 'block', content: 'paragraph', isolating: true } })

const plugins = [...nested, toggle, toggleSummary, toggleBody, card, head, body, solo, box]
const registry = new Registry(plugins)

const ctx = (plugin: AnyPlugin): PluginContext<any, any> => ({
  editor: {} as Editor,
  name: plugin.name,
  options: plugin.spec.options ?? {},
  getState: () => undefined,
  storage: undefined,
  commands: {},
})

/** Normalizes `d` in a fresh tr (the whole doc is checked, as on load). */
function run(d: DeepReadonly<Doc>): Transaction {
  const tr = new Transaction({ doc: d as Doc, selection: null, storedMarks: null, pluginStates: new Map() }, registry, { dev: true })
  normalize(tr, ctx)
  return tr
}

/** Normalizes `d`, checks the result is valid, invertible and stable, and returns it without ids. */
function normalized(d: Doc): unknown {
  const tr = run(d)
  expect(isValidDoc(tr.doc, registry)).toBe(true)
  expect(tr.ops.reduce(applyOp, d)).toEqual(tr.doc)
  expect([...tr.ops].reverse().map(invertOp).reduce(applyOp, tr.doc as Doc)).toEqual(d)
  expect(run(tr.doc).ops).toEqual([])
  return stripIds(tr.doc)
}

const T = (summary: string, ...blocks: ElementNode[]) =>
  el('toggle', el('toggleSummary', txt(summary)), el('toggleBody', ...blocks))

let warn: ReturnType<typeof vi.spyOn>
afterEach(() => {
  expect(warn).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})
const watch = () => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
}

describe('the content rule loses no text', () => {
  it('[head, p, p] and [head, body(p), p] both become [head, body(p, p)]', () => {
    watch()
    const want = stripIds(doc(el('card', el('head', txt('h')), el('body', p('a'), p('b')))))
    expect(normalized(doc(el('card', el('head', txt('h')), p('a'), p('b'))))).toEqual(want)
    expect(normalized(doc(el('card', el('head', txt('h')), el('body', p('a')), p('b'))))).toEqual(want)
  })

  it('A: a toggle holding a summary and two loose paragraphs keeps both in its body', () => {
    watch()
    expect(normalized(doc(el('toggle', el('toggleSummary', txt('s')), p('a'), p('b'))))).toEqual(stripIds(doc(T('s', p('a'), p('b')))))
  })

  it('B: a paragraph after the body goes into the body', () => {
    watch()
    expect(normalized(doc(el('toggle', el('toggleSummary', txt('s')), el('toggleBody', p('a')), p('b'))))).toEqual(
      stripIds(doc(T('s', p('a'), p('b')))),
    )
  })

  it('a loose inline run after the body goes into the body as one paragraph', () => {
    watch()
    expect(
      normalized(doc(el('toggle', el('toggleSummary', txt('s')), el('toggleBody', p('a')), txt('loose '), txt('t', 'bold')))),
    ).toEqual(stripIds(doc(T('s', p('a'), p(txt('loose '), txt('t', 'bold'))))))
  })

  it('a textblock that fits nowhere is lifted out after its parent as a default block (anti-goal: no silent loss)', () => {
    watch()
    // `solo` holds exactly one head: a second one cannot stay, be wrapped, appended or unwrapped there.
    expect(normalized(doc(el('solo', el('head', txt('a')), el('head', txt('b')))))).toEqual(
      stripIds(doc(el('solo', el('head', txt('a'))), p('b'))),
    )
  })

  it('a textblock that fits nowhere deep inside is lifted out to the nearest ancestor taking a default block', () => {
    watch()
    expect(normalized(doc(el('quote', el('solo', el('head', txt('a')), el('head', txt('b'))))))).toEqual(
      stripIds(doc(el('quote', el('solo', el('head', txt('a'))), p('b')))),
    )
  })

  it('a lifted textblock keeps its inline content and marks', () => {
    watch()
    expect(normalized(doc(el('solo', el('head', txt('a')), el('head', txt('b'), txt('c', 'bold')))))).toEqual(
      stripIds(doc(el('solo', el('head', txt('a'))), p(txt('b'), txt('c', 'bold')))),
    )
  })

  describe('a misfit textblock that can be unwrapped in place stays at its level (not pulled into the previous container)', () => {
    // Without `card` and `solo`, nothing wraps a head: only unwrapping it keeps its content.
    const bare = plugins.filter((pl) => pl.name !== 'card' && pl.name !== 'solo')
    const load = (d: Doc) => stripIds(createTestEditor({ plugins: bare, doc: d }).getJSON())
    const bt = () => el('head', txt('t', 'bold'))

    it('K: after a quote at the root', () => {
      watch()
      expect(load(doc(el('quote', p('a')), bt()))).toEqual(stripIds(doc(el('quote', p('a')), p(txt('t', 'bold')))))
    })

    it('L: after a quote inside a quote', () => {
      watch()
      expect(load(doc(el('quote', el('quote', p('a')), bt())))).toEqual(
        stripIds(doc(el('quote', el('quote', p('a')), p(txt('t', 'bold'))))),
      )
    })

    it('M: after a list at the root', () => {
      watch()
      expect(load(doc(el('bulletList', el('listItem', p('a'))), bt()))).toEqual(
        stripIds(doc(el('bulletList', el('listItem', p('a'))), p(txt('t', 'bold')))),
      )
    })

    it('N: after a quote in a table cell', () => {
      watch()
      const cell = (...c: ElementNode[]) => doc(el('table', el('tableRow', el('tableCell', ...c))))
      expect(load(cell(el('quote', p('a')), bt()))).toEqual(stripIds(cell(el('quote', p('a')), p(txt('t', 'bold')))))
    })
  })

  it('a textblock after a toggle body that takes inline content joins the body, marks kept', () => {
    watch()
    // Without `card` and `solo`, nothing in the body can wrap a head: it joins as inline content, rewrapped there.
    const d = doc(el('toggle', el('toggleSummary', txt('s')), el('toggleBody', p('a')), el('head', txt('t', 'bold'))))
    const e = createTestEditor({ plugins: plugins.filter((pl) => pl.name !== 'card' && pl.name !== 'solo'), doc: d })
    expect(stripIds(e.getJSON())).toEqual(stripIds(doc(T('s', p('a'), p(txt('t', 'bold'))))))
  })
})

describe('HTML into a toggle loses no text', () => {
  const editor = () => createTestEditor({ plugins, doc: doc(p('x')), selection: sel([0, 0], 1) })

  it('C: a details with three paragraphs keeps them all in its body', () => {
    watch()
    const e = editor()
    e.setContent('<details><summary>s</summary><p>a</p><p>b</p><p>c</p></details>')
    expect(stripIds(e.getJSON())).toEqual(stripIds(doc(T('s', p('a'), p('b'), p('c')))))
  })

  it('D: a loose inline run then a paragraph keeps both', () => {
    watch()
    const e = editor()
    e.setContent('<details><summary>s</summary>loose <b>t</b><p>b</p></details>')
    expect(stripIds(e.getJSON())).toEqual(stripIds(doc(T('s', p(txt('loose '), txt('t', 'bold')), p('b')))))
  })

  it('a pasted details between two paragraphs is repaired, not rejected', () => {
    watch()
    const e = createTestEditor({ plugins, doc: doc(p('x')), selection: sel([0, 0], 1) })
    const transfer = { getData: (t: string) => (t === 'text/html' ? html : '') } as unknown as DataTransfer
    const html = '<p>pre</p><details><summary>s</summary><p>a</p><p>b</p></details><p>post</p>'
    expect(e.handleIntent({ inputType: 'insertFromPaste', data: null, dataTransfer: transfer, range: null })).toBe(true)
    const out = stripIds(e.getJSON()) as Doc
    expect(isValidDoc(e.getJSON(), registry)).toBe(true)
    expect(out.children).toContainEqual(stripIds(T('s', p('a'), p('b'))))
    const json = JSON.stringify(out)
    expect(json).toContain('pre')
    expect(json).toContain('post')
  })

  it('a lone pasted details is repaired, not a no-op', () => {
    watch()
    const e = createTestEditor({ plugins, doc: doc(p('x')), selection: sel([0, 0], 1) })
    const transfer = { getData: (t: string) => (t === 'text/html' ? html : '') } as unknown as DataTransfer
    const html = '<details><summary>s</summary><p>a</p></details>'
    expect(e.handleIntent({ inputType: 'insertFromPaste', data: null, dataTransfer: transfer, range: null })).toBe(true)
    expect((stripIds(e.getJSON()) as Doc).children).toContainEqual(stripIds(T('s', p('a'))))
  })
})

describe('a paste that fits nowhere', () => {
  const paste = (data: Record<string, string>) => {
    const e = createTestEditor({ plugins, doc: doc(el('box', p('x'))), selection: sel([0, 0, 0], 1) })
    const transfer = { getData: (t: string) => data[t] ?? '' } as unknown as DataTransfer
    const handled = e.handleIntent({ inputType: 'insertFromPaste', data: null, dataTransfer: transfer, range: null })
    return { handled, doc: stripIds(e.getJSON()) }
  }

  it('falls back to the plain-text flavor', () => {
    watch()
    expect(paste({ 'text/html': '<p>a</p><p>b</p>', 'text/plain': 'ab' })).toEqual({
      handled: true,
      doc: stripIds(doc(el('box', p('xab')))),
    })
  })

  it('reports false, with no ops, when no flavor fits', () => {
    watch()
    expect(paste({ 'text/html': '<p>a</p><p>b</p>' })).toEqual({ handled: false, doc: stripIds(doc(el('box', p('x')))) })
  })
})

/** Small deterministic PRNG (mulberry32). */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TYPES = [
  'paragraph',
  'quote',
  'bulletList',
  'listItem',
  'table',
  'tableRow',
  'tableCell',
  'code',
  'toggle',
  'toggleSummary',
  'toggleBody',
  'card',
  'head',
  'body',
  'solo',
  'box',
]

function randomNode(rand: () => number, depth: number): Node {
  if (depth >= 4 || rand() < 0.3) return rand() < 0.3 ? txt('tt', 'bold') : txt('t')
  const type = TYPES[Math.floor(rand() * TYPES.length)]!
  const count = Math.floor(rand() * 4)
  return el(type, ...Array.from({ length: count }, () => randomNode(rand, depth + 1)))
}

const textLength = (n: DeepReadonly<Node> | DeepReadonly<Doc>): number =>
  'text' in n ? n.text.length : (n.children ?? []).reduce((s: number, c: DeepReadonly<Node>) => s + textLength(c), 0)

describe('normalize: no text lost (fuzz)', () => {
  it('1000 seeded random trees keep every character, end valid and stable', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    warn = vi.fn() as never
    for (let seed = 1; seed <= 1000; seed++) {
      const rand = prng(seed)
      const children = Array.from({ length: 1 + Math.floor(rand() * 4) }, () => randomNode(rand, 0))
      const d = { type: 'doc', children } as Doc
      const tr = run(d)
      expect(isValidDoc(tr.doc, registry), `seed ${seed}`).toBe(true)
      expect(textLength(tr.doc), `seed ${seed} keeps its text`).toBe(textLength(d))
      expect(tr.ops.length, `seed ${seed}`).toBeLessThan(1000)
      expect(run(tr.doc).ops, `seed ${seed} is idempotent`).toEqual([])
    }
  })
})
