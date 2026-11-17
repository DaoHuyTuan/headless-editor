// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { definePlugin } from '../src/plugin/define'
import {
  createId,
  defineSuggestion,
  getSuggestion,
  replaceAtTriggers,
  type Suggestion,
  type SuggestionState,
} from '../src/index'
import type { Doc, ElementNode, Node, Selection } from '../src/model/types'
import { createSelection } from '../src/model/selection'
import { createTestEditor, doc, el, sel, txt } from '../src/testing/index'
import { testCode, testParagraph } from './fixtures'

const p = (...children: (Node | string)[]): ElementNode =>
  el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))

interface Pending {
  query: string
  signal: AbortSignal | undefined
  resolve: (items: unknown[]) => void
  reject: (e: unknown) => void
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

afterEach(() => {
  document.body.replaceChildren()
})

/** An async suggestion with an inline atom `chip` (like mention). */
function makeAsync(
  opts: { allowSpaces?: boolean; enter?: 'always' | 'highlighted'; extras?: boolean; tab?: boolean; name?: string } = {},
) {
  const requests: Pending[] = []
  const selected: unknown[] = []
  const s: Suggestion<string, string> = defineSuggestion<string, string, { trigger: string }>({
    commands: { accept: 'acceptChip', move: 'moveChip', close: 'closeChip' },
    char: (o) => o.trigger,
    allowSpaces: opts.allowSpaces,
    enter: opts.enter,
    tab: opts.tab,
    decorationClass: 'chip-query',
    isItem: (v: unknown): v is string => typeof v === 'string',
    items: (_ctx, query, { signal }) =>
      new Promise<unknown[]>((resolve, reject) => {
        requests.push({ query, signal, resolve, reject })
      }),
    extraEntries: opts.extras ? (_ctx, query, items) => (query !== '' && !items.includes(query) ? [`new:${query}`] : []) : undefined,
    select: (ctx, tr, entry) => {
      selected.push(entry)
      const label = entry.type === 'item' ? entry.item : entry.extra
      return s.insertNode(ctx, tr, () => ({ id: createId(), type: 'chip', data: { label }, children: [] }))
    },
  })
  const plugin = definePlugin({
    name: opts.name ?? 'chip',
    priority: 160,
    node: { kind: 'inline', atom: true },
    options: { trigger: '@' },
    commands: (ctx) => {
      const c = s.commands(ctx)
      return { closeChip: c.close, moveChip: c.move, acceptChip: c.accept }
    },
    ...s.spec,
  })
  return { s, plugin, requests, selected }
}

/** A sync suggestion without a node (like the slash menu). */
function makeSync(opts: { allowSpaces?: boolean; openOn?: 'caret' | 'typing'; closeOnHistory?: boolean; trigger?: string } = {}) {
  const runs: string[] = []
  const all = ['alpha', 'beta', 'gamma']
  const s = defineSuggestion<string>({
    commands: { accept: 'runCmd', move: 'moveCmd', close: 'closeCmd' },
    char: () => opts.trigger ?? '/',
    allowSpaces: opts.allowSpaces,
    openOn: opts.openOn,
    closeOnHistory: opts.closeOnHistory,
    tab: true,
    decorationClass: 'cmd-query',
    items: (_ctx, query) => all.filter((i) => i.includes(query)),
    select: (ctx, tr, entry, st) => {
      if (entry.type !== 'item' || !st.range) return false
      tr.setSelection(createSelection([{ anchor: st.range.start, focus: st.range.end }]))
      tr.deleteRange()
      runs.push(entry.item)
      return tr.docChanged
    },
  })
  const plugin = definePlugin({
    name: 'cmd',
    priority: 160,
    commands: (ctx) => {
      const c = s.commands(ctx)
      return { closeCmd: c.close, moveCmd: c.move, runCmd: c.accept }
    },
    ...s.spec,
  })
  return { s, plugin, runs }
}

function mount(plugins: Parameters<typeof createTestEditor>[0]['plugins'], content: Doc = doc(p('')), selection: Selection = sel([0, 0], 0)) {
  const editor = createTestEditor({ plugins: [testParagraph, testCode, ...plugins], doc: content, selection })
  const root = document.createElement('div')
  document.body.appendChild(root)
  editor.mount(root)
  editor.view!.focus()
  const input = (inputType: string, data: string | null = null) => {
    const e = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType, data })
    root.dispatchEvent(e)
    return e
  }
  const type = (text: string) => {
    for (const ch of text) input('insertText', ch)
  }
  const key = (k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init })
    root.dispatchEvent(e)
    return e
  }
  return { editor, root, type, key, input }
}

/** Moves the selection (a committed selection change, as a click). */
function select(editor: ReturnType<typeof createTestEditor>, selection: Selection) {
  const tr = editor.createTransaction()
  tr.setSelection(selection)
  editor.dispatch(tr)
}

const stateOf = <I, E = never>(editor: { getPluginState<T>(name: string): T }, name: string) =>
  editor.getPluginState<SuggestionState<I, E>>(name)

describe('defineSuggestion: async items', () => {
  it('opens on the trigger, asks every query, applies only the latest response', async () => {
    const { plugin, requests } = makeAsync()
    const t = mount([plugin])
    t.type('@ab')
    expect(stateOf(t.editor, 'chip')).toMatchObject({ open: true, query: 'ab', items: [], index: 0, pending: true })
    expect(requests.map((r) => r.query)).toEqual(['', 'a', 'ab'])
    // Superseded requests are aborted.
    expect(requests.map((r) => r.signal?.aborted)).toEqual([true, true, false])
    requests[0]!.resolve(['stale'])
    await flush()
    expect(stateOf(t.editor, 'chip')).toMatchObject({ items: [], pending: true })
    requests[2]!.resolve(['abc', 7, 'abd'])
    await flush()
    expect(stateOf(t.editor, 'chip')).toMatchObject({ items: ['abc', 'abd'], pending: false, index: 0 })
  })

  it('a rejection closes quietly; the decoration covers the open trigger', async () => {
    const { plugin, requests } = makeAsync()
    const t = mount([plugin])
    t.type('@a')
    expect(t.root.querySelector('.chip-query')?.textContent).toBe('@a')
    requests[1]!.reject(new Error('x'))
    await flush()
    expect(stateOf(t.editor, 'chip').open).toBe(false)
  })

  it('Enter "always": accepts with items, is swallowed while pending, goes to the editor with no results', async () => {
    const { plugin, requests, selected } = makeAsync()
    const t = mount([plugin])
    t.type('@a')
    expect(t.key('Enter').defaultPrevented).toBe(true)
    expect(t.editor.state.doc.children).toHaveLength(1)
    requests[1]!.resolve([])
    await flush()
    expect(t.key('Enter').defaultPrevented).toBe(false)
    t.type(' @b')
    requests[requests.length - 1]!.resolve(['bob'])
    await flush()
    expect(t.key('Enter').defaultPrevented).toBe(true)
    expect(selected).toEqual([{ type: 'item', item: 'bob' }])
    expect(stateOf(t.editor, 'chip').open).toBe(false)
  })

  it('extra entries come after the items and are never pre-highlighted; "highlighted" Enter policy', async () => {
    const { plugin, requests, selected } = makeAsync({ enter: 'highlighted', extras: true, tab: true })
    const t = mount([plugin])
    t.type('@')
    requests[0]!.resolve(['x'])
    await flush()
    // Empty query: Enter is the editor's even with an item highlighted.
    expect(t.key('Enter').defaultPrevented).toBe(false)
    t.editor.commands.undo()
    t.type('@zz')
    requests[requests.length - 1]!.resolve([])
    await flush()
    expect(stateOf<string, string>(t.editor, 'chip')).toMatchObject({ items: [], extras: ['new:zz'], index: -1 })
    expect(t.key('Enter').defaultPrevented).toBe(false)
    expect(selected).toEqual([])
    t.editor.commands.undo()
    t.type('@zz')
    requests[requests.length - 1]!.resolve([])
    await flush()
    t.key('ArrowDown')
    expect(stateOf(t.editor, 'chip').index).toBe(0)
    expect(t.key('Enter').defaultPrevented).toBe(true)
    expect(selected).toEqual([{ type: 'extra', extra: 'new:zz' }])
  })

  it('Tab accepts the first entry when none is highlighted', async () => {
    const { plugin, requests, selected } = makeAsync({ extras: true, tab: true })
    const t = mount([plugin])
    t.type('@q')
    requests[requests.length - 1]!.resolve([])
    await flush()
    expect(t.key('Tab').defaultPrevented).toBe(true)
    expect(selected).toEqual([{ type: 'extra', extra: 'new:q' }])
  })

  it('Escape dismisses the trigger: it never reopens until typed again', async () => {
    const { plugin } = makeAsync()
    const t = mount([plugin])
    t.type('@a')
    expect(t.key('Escape').defaultPrevented).toBe(true)
    expect(stateOf(t.editor, 'chip').open).toBe(false)
    t.type('b')
    expect(stateOf(t.editor, 'chip').open).toBe(false)
    t.type(' @')
    expect(stateOf(t.editor, 'chip')).toMatchObject({ open: true, query: '' })
  })

  it('no popup in a text-only block (the default allowedAt)', () => {
    const { plugin } = makeAsync()
    const t = mount([plugin], doc(el('code', txt(''))))
    t.type('@a')
    expect(stateOf(t.editor, 'chip').open).toBe(false)
  })

  it('accepting replaces the trigger at every caret with the same trigger and query', async () => {
    const { plugin, requests } = makeAsync()
    const t = mount([plugin], doc(p('@a'), p('@a'), p('@b')))
    select(t.editor, 
      createSelection([
        { anchor: { path: [0, 0], offset: 2 }, focus: { path: [0, 0], offset: 2 } },
        { anchor: { path: [1, 0], offset: 2 }, focus: { path: [1, 0], offset: 2 } },
        { anchor: { path: [2, 0], offset: 2 }, focus: { path: [2, 0], offset: 2 } },
      ]),
    )
    expect(stateOf(t.editor, 'chip')).toMatchObject({ open: true, query: 'a' })
    requests[requests.length - 1]!.resolve(['ann'])
    await flush()
    expect(getSuggestion(t.editor, 'chip')!.accept()).toBe(true)
    const kids = (i: number) => (t.editor.state.doc.children[i] as ElementNode).children!.map((c) => ('text' in c ? c.text : c.type))
    expect([kids(0), kids(1), kids(2)]).toEqual([
      ['', 'chip', ' '],
      ['', 'chip', ' '],
      ['@b'],
    ])
  })
})

describe('defineSuggestion: commands, abort, shared triggers', () => {
  it('keys and getSuggestion run the plugin own commands, so an extend override applies', async () => {
    const { plugin, requests, selected } = makeAsync()
    const calls: string[] = []
    const extended = plugin.extend((parent) => ({
      commands: (ctx) => ({
        ...parent.commands!(ctx),
        acceptChip: () => () => {
          calls.push('accept')
          return false
        },
        moveChip: () => () => {
          calls.push('move')
          return false
        },
      }),
    }))
    const t = mount([extended])
    t.type('@a')
    requests[requests.length - 1]!.resolve(['ann', 'al'])
    await flush()
    t.key('ArrowDown')
    t.key('Enter')
    getSuggestion(t.editor, 'chip')!.accept(1)
    expect(calls).toEqual(['move', 'accept', 'accept'])
    expect(selected).toEqual([])
    expect(stateOf(t.editor, 'chip')).toMatchObject({ open: true, index: 0 })
  })

  it('dev mode reports (once) a config.commands name the plugin did not bind', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = defineSuggestion<string>({
      commands: { accept: 'acceptTypo', move: 'moveCmd', close: 'closeCmd' },
      char: () => '/',
      decorationClass: 'cmd-query',
      items: () => ['x'],
      select: () => false,
    })
    const plugin = definePlugin({
      name: 'cmd',
      priority: 160,
      commands: (ctx) => {
        const c = s.commands(ctx)
        return { closeCmd: c.close, moveCmd: c.move, acceptCmd: c.accept }
      },
      ...s.spec,
    })
    const t = mount([plugin])
    t.type('/')
    t.key('Enter')
    t.key('Enter')
    expect(errors).toHaveBeenCalledTimes(1)
    expect(String(errors.mock.calls[0]![0])).toContain('acceptTypo')
    expect(String(errors.mock.calls[0]![0])).toContain('cmd')
    errors.mockRestore()
  })

  it('Escape or accepting while a request is pending aborts its signal', async () => {
    const { plugin, requests } = makeAsync()
    const t = mount([plugin])
    t.type('@a')
    const pending = requests[requests.length - 1]!
    expect(pending.signal?.aborted).toBe(false)
    t.key('Escape')
    expect(pending.signal?.aborted).toBe(true)
    t.type(' @b')
    const second = requests[requests.length - 1]!
    expect(second.signal?.aborted).toBe(false)
    // The close command (a view's close) too.
    expect(getSuggestion(t.editor, 'chip')!.close()).toBe(true)
    expect(second.signal?.aborted).toBe(true)
    // A late response is still ignored.
    second.resolve(['bob'])
    await flush()
    expect(stateOf(t.editor, 'chip').open).toBe(false)
  })

  it('a trigger dismissed by one suggestion does not open another one with the same trigger', () => {
    const a = makeAsync({ name: 'chip' })
    const b = makeAsync({ name: 'chip2' })
    const t = mount([a.plugin, b.plugin])
    t.type('@')
    expect(stateOf(t.editor, 'chip').open).toBe(true)
    expect(stateOf(t.editor, 'chip2').open).toBe(false)
    t.key('Escape')
    t.type('b')
    expect(stateOf(t.editor, 'chip').open).toBe(false)
    expect(stateOf(t.editor, 'chip2').open).toBe(false)
    t.type(' @')
    expect(stateOf(t.editor, 'chip').open).toBe(true)
  })
})

describe('defineSuggestion: sync items', () => {
  it('sync items apply in the open tr (never pending); moving wraps', () => {
    const { plugin } = makeSync()
    const t = mount([plugin])
    t.type('/')
    expect(stateOf(t.editor, 'cmd')).toMatchObject({ open: true, items: ['alpha', 'beta', 'gamma'], pending: false, index: 0 })
    t.key('ArrowUp')
    expect(stateOf(t.editor, 'cmd').index).toBe(2)
    t.type('a')
    expect(stateOf(t.editor, 'cmd')).toMatchObject({ items: ['alpha', 'beta', 'gamma'], index: 2 })
    t.type('l')
    expect(stateOf(t.editor, 'cmd')).toMatchObject({ items: ['alpha'], index: 0 })
  })

  it('openOn "typing": only a typed trigger opens it (not the caret put after one, not a paste)', () => {
    const { plugin } = makeSync({ openOn: 'typing' })
    const t = mount([plugin], doc(p('x /al')), sel([0, 0], 0))
    select(t.editor, sel([0, 0], 5))
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
    select(t.editor, sel([0, 0], 1))
    t.input('insertFromPaste', ' /')
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
    t.type(' /')
    expect(stateOf(t.editor, 'cmd').open).toBe(true)
  })

  it('closeOnHistory: undo closes and dismisses', () => {
    const { plugin } = makeSync({ closeOnHistory: true })
    const t = mount([plugin])
    t.type('x /a')
    expect(stateOf(t.editor, 'cmd').open).toBe(true)
    t.editor.commands.undo()
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
  })

  it('accept runs select with the highlighted item; Enter and Tab accept', () => {
    const { plugin, runs } = makeSync()
    const t = mount([plugin])
    t.type('/b')
    expect(t.key('Tab').defaultPrevented).toBe(true)
    expect(runs).toEqual(['beta'])
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
    t.type('/')
    t.key('ArrowDown')
    t.key('Enter')
    expect(runs).toEqual(['beta', 'beta'])
  })

  it("select gets the accept command's props: props.commands run on the same tr (one dispatch)", () => {
    const s = defineSuggestion<string>({
      commands: { accept: 'runCmd', move: 'moveCmd', close: 'closeCmd' },
      char: () => '/',
      decorationClass: 'cmd-query',
      items: () => ['x'],
      select: (_ctx, tr, _entry, st, props) => {
        tr.setSelection(createSelection([{ anchor: st.range!.start, focus: st.range!.end }]))
        tr.deleteRange()
        return props.tr === tr && props.commands.insertText!('done')
      },
    })
    const plugin = definePlugin({
      name: 'cmd',
      priority: 160,
      commands: (ctx) => {
        const c = s.commands(ctx)
        return { closeCmd: c.close, moveCmd: c.move, runCmd: c.accept }
      },
      ...s.spec,
    })
    const t = mount([plugin])
    t.type('/')
    let trs = 0
    t.editor.on('transaction', () => trs++)
    t.key('Enter')
    expect(t.editor.getJSON().children[0]).toMatchObject({ children: [{ text: 'done' }] })
    expect(trs).toBe(1)
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
  })

  it('getSuggestion runs the commands of a registered suggestion', () => {
    const { plugin, runs } = makeSync()
    const t = mount([plugin])
    expect(getSuggestion(t.editor, 'nope')).toBeUndefined()
    const h = getSuggestion(t.editor, 'cmd')!
    t.type('/')
    expect(h.move(1)).toBe(true)
    expect(stateOf(t.editor, 'cmd').index).toBe(1)
    expect(h.accept(2)).toBe(true)
    expect(runs).toEqual(['gamma'])
    t.type('/')
    expect(h.close()).toBe(true)
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
  })
})

describe('defineSuggestion: arbitration', () => {
  it.each([
    ['chip first', true],
    ['cmd first', false],
  ])('one popup at a time, whatever the plugin order (%s)', async (_label, chipFirst) => {
    const a = makeAsync({ allowSpaces: true })
    const b = makeSync()
    const t = mount(chipFirst ? [a.plugin, b.plugin] : [b.plugin, a.plugin])
    t.type('@x /')
    // '@x /' matches both (the chip query allows spaces): the open one keeps the popup.
    expect(stateOf(t.editor, 'chip')).toMatchObject({ open: true, query: 'x /' })
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
    // Keys go to the open one only.
    a.requests[a.requests.length - 1]!.resolve(['x', 'y'])
    await flush()
    t.key('ArrowDown')
    expect(stateOf(t.editor, 'chip').index).toBe(1)
    expect(stateOf(t.editor, 'cmd').open).toBe(false)
  })

  it('a suggestion closed because its trigger is gone lets the other open in the same change', () => {
    const a = makeAsync({ allowSpaces: true })
    const b = makeSync({ trigger: '/' })
    for (const order of [
      [a.plugin, b.plugin],
      [b.plugin, a.plugin],
    ] as const) {
      const t = mount([...order])
      t.type('@x /')
      expect(stateOf(t.editor, 'chip').open).toBe(true)
      expect(stateOf(t.editor, 'cmd').open).toBe(false)
      // Removing the '@' ends the chip query; the '/' is still before the caret.
      const tr = t.editor.createTransaction()
      tr.setSelection(createSelection([{ anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 1 } }]))
      tr.deleteRange()
      tr.setSelection(sel([0, 0], 3))
      t.editor.dispatch(tr)
      expect(stateOf(t.editor, 'chip').open).toBe(false)
      expect(stateOf(t.editor, 'cmd')).toMatchObject({ open: true, query: '' })
      t.editor.destroy()
    }
  })
})

describe('replaceAtTriggers', () => {
  it('builds at every caret whose trigger and query match; false when none', () => {
    const editor = createTestEditor({
      plugins: [testParagraph],
      doc: doc(p('a #t'), p('#t'), p('#u')),
      selection: createSelection([
        { anchor: { path: [0, 0], offset: 4 }, focus: { path: [0, 0], offset: 4 } },
        { anchor: { path: [1, 0], offset: 2 }, focus: { path: [1, 0], offset: 2 } },
        { anchor: { path: [2, 0], offset: 2 }, focus: { path: [2, 0], offset: 2 } },
      ]),
    })
    const tr = editor.createTransaction()
    const build = vi.fn(() => [txt('X')])
    expect(replaceAtTriggers(tr, { char: '#', query: 't' }, build)).toBe(true)
    expect(build).toHaveBeenCalledTimes(2)
    expect(tr.doc.children.map((b) => (b as ElementNode).children!.map((c) => ('text' in c ? c.text : '')).join(''))).toEqual([
      'a X',
      'X',
      '#u',
    ])
    expect(replaceAtTriggers(editor.createTransaction(), { char: '#', query: 'zz' }, build)).toBe(false)
  })
})
