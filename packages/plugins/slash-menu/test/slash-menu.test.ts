// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createId,
  mainRange,
  definePlugin,
  type AnyPlugin,
  type Command,
  type DeepReadonly,
  type Doc,
  type Editor,
  type ElementNode,
  type Node,
  type Transaction,
} from '@penline/core'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { blockquote } from '@penline/blockquote'
import { codeBlock } from '@penline/code-block'
import { image } from '@penline/image'
import { lists } from '@penline/list'
import { mention, type MentionState } from '@penline/mention'
import { paragraph } from '@penline/paragraph'
import { tablePlugins } from '@penline/table'
import { togglePlugins } from '@penline/toggle'
import {
  SLASH_QUERY_CLASS,
  defaultSlashItems,
  filterSlashItems,
  slashMenu,
  type SlashItem,
  type SlashMenuOptions,
  type SlashMenuState,
} from '../src/index'

const p = (...children: Node[]) => el('paragraph', ...children)
const flush = () => new Promise<void>((r) => setTimeout(r, 0))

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

type AnyEditor = Editor<readonly AnyPlugin[]>

/**
 * Items whose `run` records its calls and returns true (applied, so the deletion stays), and, for
 * `quote`, wraps in a blockquote.
 */
function recordingItems() {
  const calls: { id: string; caret: unknown; text: string }[] = []
  const item = (id: string, title: string, extra: Partial<SlashItem> = {}): SlashItem => ({
    id,
    title,
    run: (editor, range) => {
      calls.push({ id, caret: range, text: textOf(editor.state.doc) })
      return true
    },
    ...extra,
  })
  const items: SlashItem[] = [
    item('text', 'Text', { group: 'Basic' }),
    item('h1', 'Heading', { keywords: ['title', 'h1'], group: 'Basic' }),
    item('bullet', 'Bulleted list', { keywords: ['ul'], group: 'Lists' }),
    item('quote', 'Quote', {
      keywords: ['blockquote'],
      group: 'Basic',
      run: (editor, range) => {
        calls.push({ id: 'quote', caret: range, text: textOf(editor.state.doc) })
        ;(editor as AnyEditor as Editor<readonly [typeof blockquote]>).commands.toggleBlockquote()
      },
    }),
  ]
  return { items, calls }
}

/** The texts of `n`, blocks joined by `|`. */
function textOf(n: DeepReadonly<Doc | Node>): string {
  return 'text' in n ? n.text : ((n as { children?: readonly Node[] }).children ?? []).map(textOf).join('|')
}

function setup(
  content: Doc = doc(p(txt(''))),
  opts: Partial<SlashMenuOptions> = {},
  extra: AnyPlugin[] = [],
  caret = sel([0, 0], 0),
) {
  const editor = createTestEditor({
    plugins: [paragraph, blockquote, codeBlock, ...lists, ...extra, slashMenu.configure(opts)] as AnyPlugin[],
    doc: content,
    selection: caret,
  }) as AnyEditor
  const root = document.createElement('div')
  document.body.appendChild(root)
  editor.mount(root)
  editor.view!.focus()
  const state = () => editor.getPluginState<SlashMenuState>('slashMenu')
  const type = (text: string) => {
    for (const ch of text)
      root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: ch }))
  }
  const key = (k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init })
    root.dispatchEvent(e)
    return e
  }
  const commands = editor.commands as unknown as Record<string, (...a: unknown[]) => boolean>
  return { editor, root, state, type, key, commands }
}

const ids = (items: readonly SlashItem[]) => items.map((i) => i.id)

describe('slash menu: opening', () => {
  it('typing / in an empty paragraph opens the menu with every item, ordered by group', () => {
    const { items } = recordingItems()
    const { state, type } = setup(undefined, { items })
    type('/')
    expect(state()).toMatchObject({ open: true, query: '', index: 0 })
    expect(state().range).toEqual({ start: { path: [0, 0], offset: 0 }, end: { path: [0, 0], offset: 1 } })
    // Groups in first-appearance order (Basic, Lists), items in input order within each group.
    expect(ids(state().items)).toEqual(['text', 'h1', 'quote', 'bullet'])
  })

  it('opens after a space, not in the middle of a word', () => {
    const { items } = recordingItems()
    const { state, type } = setup(undefined, { items })
    type('a/')
    expect(state().open).toBe(false)
    type(' /q')
    expect(state()).toMatchObject({ open: true, query: 'q' })
  })

  it('does not open in a text-only block (code block)', () => {
    const { items } = recordingItems()
    const { state, type } = setup(doc(el('codeBlock', { language: 'plaintext' }, txt(''))), { items })
    type('/')
    expect(state().open).toBe(false)
  })

  it('does not open while unmounted', () => {
    const editor = createTestEditor({ plugins: [paragraph, slashMenu], doc: doc(p(txt('/'))), selection: sel([0, 0], 1) })
    editor.commands.insertText('x')
    expect(editor.getPluginState<SlashMenuState>('slashMenu').open).toBe(false)
  })

  it('a custom trigger works', () => {
    const { items } = recordingItems()
    const { state, type } = setup(undefined, { items, trigger: ';' })
    type('/a ;h')
    expect(state()).toMatchObject({ open: true, query: 'h' })
  })

  it('decorates the open trigger range', () => {
    const { items } = recordingItems()
    const { root, type } = setup(undefined, { items })
    type('/qu')
    expect(root.querySelector(`.${SLASH_QUERY_CLASS}`)?.textContent).toBe('/qu')
  })
})

describe('slash menu: filtering', () => {
  it('filters by title and keywords, case-insensitively', () => {
    const { items } = recordingItems()
    const { state, type } = setup(undefined, { items })
    type('/QUO')
    expect(ids(state().items)).toEqual(['quote'])
  })

  it('filterSlashItems matches title substrings and keyword substrings', () => {
    const { items } = recordingItems()
    expect(ids(filterSlashItems(items, 'list'))).toEqual(['bullet'])
    expect(ids(filterSlashItems(items, 'ul'))).toEqual(['bullet'])
    expect(ids(filterSlashItems(items, 'TITLE'))).toEqual(['h1'])
    expect(ids(filterSlashItems(items, ''))).toEqual(['text', 'h1', 'bullet', 'quote'])
  })

  it('an items function gets the editor and the query; its result goes through filter', () => {
    const { items } = recordingItems()
    const fn = vi.fn(() => items)
    const { state, type, editor } = setup(undefined, { items: fn })
    type('/he')
    expect(fn).toHaveBeenLastCalledWith({ editor, query: 'he' })
    expect(ids(state().items)).toEqual(['h1'])
  })

  it('a custom filter replaces the default one', () => {
    const { items } = recordingItems()
    const { state, type } = setup(undefined, { items, filter: (list) => list.slice(0, 1) })
    type('/zzz')
    expect(ids(state().items)).toEqual(['text'])
  })

  it('items with an invalid shape are dropped', () => {
    const { items } = recordingItems()
    const bad = [{ id: '', title: 'No id', run: () => {} }, { id: 'x', title: 'No run' }, null] as unknown as SlashItem[]
    const { state, type } = setup(undefined, { items: [...bad, items[0]!] })
    type('/')
    expect(ids(state().items)).toEqual(['text'])
  })

  it('a throwing items function opens an empty menu and reports', () => {
    const { state, type } = setup(undefined, {
      items: () => {
        throw new Error('boom')
      },
    })
    type('/')
    expect(state()).toMatchObject({ open: true, items: [] })
    expect(errors.mock.calls.length).toBeGreaterThan(0)
    errors.mockClear()
  })
})

describe('slash menu: keyboard', () => {
  it('ArrowDown / ArrowUp move the highlight, wrapping', () => {
    const { items } = recordingItems()
    const { state, type, key } = setup(undefined, { items })
    type('/')
    expect(key('ArrowDown').defaultPrevented).toBe(true)
    expect(state().index).toBe(1)
    key('ArrowUp')
    key('ArrowUp')
    expect(state().index).toBe(3)
    key('ArrowDown')
    expect(state().index).toBe(0)
  })

  it.each(['Enter', 'Tab'])('%s runs the highlighted item after deleting the /query text', (k) => {
    const { items, calls } = recordingItems()
    const { state, type, key, editor } = setup(doc(p(txt('ab'))), { items }, [], sel([0, 0], 2))
    type(' /h')
    expect(key(k).defaultPrevented).toBe(true)
    expect(calls).toEqual([{ id: 'h1', caret: { start: { path: [0, 0], offset: 3 }, end: { path: [0, 0], offset: 3 } }, text: 'ab ' }])
    expect(state().open).toBe(false)
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(p(txt('ab ')))))
  })

  it('Escape closes the menu, keeps the text, and the trigger stays closed while typing on', () => {
    const { items, calls } = recordingItems()
    const { state, type, key, editor } = setup(undefined, { items })
    type('/qu')
    expect(key('Escape').defaultPrevented).toBe(true)
    expect(state().open).toBe(false)
    expect(textOf(editor.state.doc)).toBe('/qu')
    type('o')
    expect(state().open).toBe(false)
    expect(key('Enter').defaultPrevented).toBe(false)
    expect(calls).toEqual([])
  })

  it('a space closes the menu', () => {
    const { items } = recordingItems()
    const { state, type } = setup(undefined, { items })
    type('/q ')
    expect(state().open).toBe(false)
  })

  it('with no matching item only Escape is captured: Enter is left to the editor', () => {
    const { items } = recordingItems()
    const { state, type, key } = setup(undefined, { items })
    type('/zzz')
    expect(state()).toMatchObject({ open: true, items: [] })
    expect(key('ArrowDown').defaultPrevented).toBe(false)
    expect(key('Enter').defaultPrevented).toBe(false)
  })

  it('modified keys are left to the editor', () => {
    const { items, calls } = recordingItems()
    const { type, key } = setup(undefined, { items })
    type('/')
    expect(key('Enter', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(key('ArrowDown', { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(calls).toEqual([])
  })

  it('an insertParagraph beforeinput (no keydown) runs the highlighted item', () => {
    const { items, calls } = recordingItems()
    const { type, root } = setup(undefined, { items })
    type('/quo')
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' }))
    expect(calls.map((c) => c.id)).toEqual(['quote'])
  })

  it('a blur closes the menu; typing on does not reopen it, a new trigger does; unmount closes it too', () => {
    const { items } = recordingItems()
    const { state, type, editor, root } = setup(undefined, { items })
    type('/q')
    root.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    expect(state().open).toBe(false)
    editor.view!.focus()
    type('u')
    expect(state().open).toBe(false)
    type(' /')
    expect(state()).toMatchObject({ open: true, query: '' })
    editor.unmount()
    expect(state().open).toBe(false)
  })

  it('Backspace over the trigger closes the menu; typing it again reopens it', () => {
    const { items } = recordingItems()
    const { state, type, root } = setup(undefined, { items })
    type('/')
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' }))
    expect(state().open).toBe(false)
    type('/')
    expect(state().open).toBe(true)
  })
})

describe('slash menu: only a typed trigger opens it', () => {
  it.each([
    ['an IME commit (insertCompositionText)', 'insertCompositionText', true],
    ['a paste (insertFromPaste)', 'insertFromPaste', false],
  ])('%s of / opens it: %s', (_name, inputType, opens) => {
    const { items } = recordingItems()
    const { state, editor } = setup(undefined, { items })
    const tr = editor.createTransaction()
    tr.insertText('/')
    tr.setMeta('origin', 'input').setMeta('inputType', inputType)
    editor.dispatch(tr)
    expect(state().open).toBe(opens)
  })

  it('putting the caret after an existing /t does not open the menu, nor capture Enter', () => {
    const { items } = recordingItems()
    const { state, key, editor } = setup(doc(p(txt('see /t'))), { items })
    const tr = editor.createTransaction()
    tr.setSelection(sel([0, 0], 6))
    editor.dispatch(tr)
    expect(state().open).toBe(false)
    expect(key('Enter').defaultPrevented).toBe(false)
  })

  it('undo back to /quo and redo do not reopen it', () => {
    const { items } = recordingItems()
    const { state, type, key, commands, editor } = setup(undefined, { items })
    type('/quo')
    key('Enter')
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('/quo')
    expect(state().open).toBe(false)
    commands.undo!()
    commands.redo!()
    expect(textOf(editor.state.doc)).toBe('/quo')
    expect(state().open).toBe(false)
  })

  it('an undo while open closes it', () => {
    const { items } = recordingItems()
    const { state, type, commands, editor } = setup(doc(p(txt('ab'))), { items }, [], sel([0, 0], 2))
    type(' /q')
    expect(state().open).toBe(true)
    // Undo keeps the text when it was not typed in the same step: insert a separate step first.
    // A raw op: the selection maps through it, the caret stays at the trigger.
    const tr = editor.createTransaction()
    tr.apply({ type: 'insert_text', path: [0, 0], offset: 0, text: 'x' })
    editor.dispatch(tr)
    expect(textOf(editor.state.doc)).toBe('xab /q')
    expect(state().open).toBe(true)
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('ab /q')
    expect(state().open).toBe(false)
  })

  it('opens in a table cell and in a list item', () => {
    const { items } = recordingItems()
    const cell = setup(
      doc(el('table', el('tableRow', el('tableCell', p(txt('')))))),
      { items },
      tablePlugins as unknown as AnyPlugin[],
      sel([0, 0, 0, 0, 0], 0),
    )
    cell.type('/')
    expect(cell.state()).toMatchObject({ open: true, range: { start: { path: [0, 0, 0, 0, 0], offset: 0 } } })
    document.body.replaceChildren()
    const item = setup(doc(el('bulletList', el('listItem', p(txt('a '))))), { items }, [], sel([0, 0, 0, 0], 2))
    item.type('/')
    expect(item.state().open).toBe(true)
  })
})

describe('slash menu: running an item', () => {
  it('Enter on /quo wraps the paragraph in a quote; one undo restores /quo, the paragraph and the caret', () => {
    const { items } = recordingItems()
    const { type, key, editor, commands } = setup(undefined, { items })
    type('/quo')
    key('Enter')
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(el('blockquote', p(txt(''))))))
    // The editor's dispatch is its own again.
    expect(Object.hasOwn(editor, 'dispatch')).toBe(false)
    commands.undo!()
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(p(txt('/quo')))))
    expect(editor.state.selection).toEqual(sel([0, 0], 4))
    // The typing itself is the step below.
    commands.undo!()
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(p(txt('')))))
    commands.redo!()
    commands.redo!()
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(el('blockquote', p(txt(''))))))
  })

  it('selectSlashItem(i) runs item i; false when closed or out of range; can() never runs it', () => {
    const { items, calls } = recordingItems()
    const { type, commands, editor, state } = setup(undefined, { items })
    expect(commands.selectSlashItem!()).toBe(false)
    type('/')
    const can = editor.can() as unknown as Record<string, (...a: unknown[]) => boolean>
    expect(can.selectSlashItem!(1)).toBe(true)
    expect(can.selectSlashItem!(9)).toBe(false)
    expect(calls).toEqual([])
    expect(state().open).toBe(true)
    expect(commands.selectSlashItem!(3)).toBe(true)
    expect(calls.map((c) => c.id)).toEqual(['bullet'])
  })

  it('a throwing run is reported and gets the /query text back', () => {
    const items: SlashItem[] = [
      {
        id: 'bad',
        title: 'Bad',
        run: () => {
          throw new Error('nope')
        },
      },
    ]
    const { type, key, editor, state } = setup(undefined, { items })
    type('/b')
    key('Enter')
    expect(textOf(editor.state.doc)).toBe('/b')
    expect(editor.state.selection).toEqual(sel([0, 0], 2))
    expect(state().open).toBe(false)
    expect(errors.mock.calls.length).toBe(1)
    errors.mockClear()
  })

  it.each([
    ['returns false', () => false],
    ['returns nothing and changes nothing', () => undefined],
  ])('an item that %s gets the /query text back; one undo then removes the typing', (_name, run) => {
    const { type, key, editor, commands } = setup(undefined, { items: [{ id: 'no', title: 'No', run }] })
    type('/n')
    key('Enter')
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(p(txt('/n')))))
    expect(editor.state.selection).toEqual(sel([0, 0], 2))
    commands.undo!()
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(p(txt('')))))
  })

  it('without history the text is put back too', () => {
    const editor = createTestEditor({
      plugins: [
        paragraph,
        slashMenu.configure({
          items: [
            {
              id: 'no',
              title: 'No',
              // Moves the caret to the second line, then gives up: the text goes back where it was.
              run: (ed) => {
                const tr = ed.createTransaction()
                tr.setSelection(sel([1, 0], 1))
                ed.dispatch(tr)
                return false
              },
            },
          ],
        }),
      ],
      doc: doc(p(txt('')), p(txt('z'))),
      selection: sel([0, 0], 0),
      history: false,
    })
    const root = document.createElement('div')
    document.body.appendChild(root)
    editor.mount(root)
    editor.view!.focus()
    for (const ch of '/n')
      root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: ch }))
    expect(editor.commands.selectSlashItem()).toBe(true)
    expect(textOf(editor.state.doc)).toBe('/n|z')
    expect(editor.state.selection).toEqual(sel([0, 0], 2))
  })

  it('a filterTransaction veto of the action gets the /query text back', () => {
    const veto = definePlugin({
      name: 'noQuotes',
      filterTransaction: (tr) => !tr.doc.children.some((b) => b.type === 'blockquote'),
    })
    const quote: SlashItem = {
      id: 'quote',
      title: 'Quote',
      run: (editor) => (editor as unknown as Editor<readonly [typeof blockquote]>).commands.toggleBlockquote(),
    }
    const { type, key, editor } = setup(undefined, { items: [quote] }, [veto])
    type('/q')
    key('Enter')
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(p(txt('/q')))))
  })

  it('a dispatch kept by an item past its run records its own step', () => {
    let kept: ((tr: Transaction) => void) | null = null
    const items: SlashItem[] = [
      {
        id: 'keep',
        title: 'Keep',
        run: (editor) => {
          // Kept past `run` (bound: `dispatch` is a plain method again, no wrapper).
          kept = editor.dispatch.bind(editor)
          return true
        },
      },
    ]
    const { type, key, editor, commands } = setup(undefined, { items })
    type('/k')
    key('Enter')
    expect(textOf(editor.state.doc)).toBe('')
    const tr = editor.createTransaction()
    tr.insertText('X')
    kept!(tr)
    expect(textOf(editor.state.doc)).toBe('X')
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('')
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('/k')
  })

  it('a later tr (after run returns) is its own undo step', async () => {
    const items: SlashItem[] = [
      {
        id: 'later',
        title: 'Later',
        run: (editor) => {
          queueMicrotask(() => (editor as AnyEditor).commands.insertText('X'))
          return true
        },
      },
    ]
    const { type, key, editor, commands } = setup(undefined, { items })
    type('/l')
    key('Enter')
    await flush()
    expect(textOf(editor.state.doc)).toBe('X')
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('')
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('/l')
  })

  it('a command item runs on the menu tr: one tr, one undo step; can() answers for it', () => {
    const quote: SlashItem = {
      id: 'quote',
      title: 'Quote',
      command: (range) => ({ commands, tr }) => {
        expect(mainRange(tr.selection!)).toEqual({ anchor: range.start, focus: range.end })
        return commands.toggleBlockquote!()
      },
    }
    const never: SlashItem = { id: 'never', title: 'Never', command: () => () => false }
    const { type, editor, commands } = setup(undefined, { items: [quote, never] })
    type('/')
    const can = editor.can() as unknown as Record<string, (...a: unknown[]) => boolean>
    expect(can.selectSlashItem!(0)).toBe(true)
    expect(can.selectSlashItem!(1)).toBe(false)
    let trs = 0
    editor.on('transaction', ({ tr }) => {
      if (tr.docChanged) trs++
    })
    expect(commands.selectSlashItem!(1)).toBe(false)
    expect(trs).toBe(0)
    expect(textOf(editor.state.doc)).toBe('/')
    expect(commands.selectSlashItem!(0)).toBe(true)
    expect(trs).toBe(1)
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(el('blockquote', p(txt(''))))))
    commands.undo!()
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(p(txt('/')))))
  })

  it('a throwing command item is reported and dispatches nothing', () => {
    const bad: SlashItem = {
      id: 'bad',
      title: 'Bad',
      command: () => () => {
        throw new Error('nope')
      },
    }
    const { type, key, editor, state } = setup(undefined, { items: [bad] })
    type('/b')
    key('Enter')
    expect(textOf(editor.state.doc)).toBe('/b')
    expect(state().open).toBe(true)
    expect(errors.mock.calls.length).toBe(1)
    errors.mockClear()
  })

  it('an imperative item dispatching several trs joins them all to the deletion step', () => {
    const two: SlashItem = {
      id: 'two',
      title: 'Two',
      run: (editor) => {
        ;(editor as AnyEditor).commands.insertText('a')
        ;(editor as AnyEditor).commands.insertText('b')
        return true
      },
    }
    const { type, key, editor, commands } = setup(undefined, { items: [two] })
    type('/t')
    key('Enter')
    expect(textOf(editor.state.doc)).toBe('ab')
    expect(Object.hasOwn(editor, 'dispatch')).toBe(false)
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('/t')
    commands.undo!()
    expect(textOf(editor.state.doc)).toBe('')
  })

  it('with several ranges the menu follows the main caret and the item acts there alone', () => {
    const { items } = recordingItems()
    const { type, key, editor } = setup(doc(p(txt('')), p(txt('x'))), { items })
    const tr = editor.createTransaction()
    tr.setSelection({
      ranges: [
        { anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 0 } },
        { anchor: { path: [1, 0], offset: 1 }, focus: { path: [1, 0], offset: 1 } },
      ],
      main: 0,
    })
    editor.dispatch(tr)
    type('/')
    // Each caret typed a '/': the main one is at a line start, the other one mid-word.
    expect(textOf(editor.state.doc)).toBe('/|x/')
    expect(editor.getPluginState<SlashMenuState>('slashMenu').open).toBe(true)
    type('quo')
    expect(editor.getPluginState<SlashMenuState>('slashMenu')).toMatchObject({ open: true, query: 'quo' })
    key('Enter')
    expect(stripIds(editor.state.doc)).toEqual(stripIds(doc(el('blockquote', p(txt(''))), p(txt('x/quo')))))
    expect(editor.state.selection!.ranges).toHaveLength(1)
  })
})

describe('defaultSlashItems', () => {
  const divider = definePlugin({
    name: 'divider',
    node: { kind: 'block', atom: true },
    commands: (ctx) => ({
      insertDivider: (): Command => ({ tr }) => {
        tr.insertBlockNode({ id: createId(), type: ctx.name, data: {}, children: [] })
        return tr.rejected === null && tr.docChanged
      },
    }),
  })
  const button = definePlugin({
    name: 'button',
    commands: () => ({ insertButton: (): Command => () => false }),
  })
  const heading = definePlugin({ name: 'heading', node: { kind: 'block', content: 'inline' } })
  const all = (): AnyPlugin[] => [
    paragraph,
    heading,
    blockquote,
    codeBlock,
    ...lists,
    ...togglePlugins,
    ...tablePlugins,
    image.configure({ upload: async () => 'https://x/y.png' }),
    divider,
    button,
  ]
  const itemsAt = (content: Doc, caret: ReturnType<typeof sel>, plugins = all()) =>
    ids(defaultSlashItems(createTestEditor({ plugins, doc: content, selection: caret }) as AnyEditor))

  it('builds items only for the commands the editor has', () => {
    expect(itemsAt(doc(p(txt(''))), sel([0, 0], 0), [paragraph, blockquote])).toEqual(['blockquote'])
  })

  it('with every plugin, in a paragraph: each item that applies, grouped', () => {
    const editor = createTestEditor({ plugins: all(), doc: doc(p(txt(''))), selection: sel([0, 0], 0) })
    const items = defaultSlashItems(editor as AnyEditor)
    // No Text (the block is one already: `setBlockType` cannot apply); `button`'s command exists but
    // `can()` says no.
    expect(ids(items)).toEqual(['blockquote', 'codeBlock', 'toggle', 'divider', 'bulletList', 'orderedList', 'taskList', 'table', 'image'])
    for (const item of items) {
      expect(typeof item.title).toBe('string')
      expect(typeof item.group).toBe('string')
    }
  })

  it('Text is offered in a block of another type', () => {
    expect(itemsAt(doc(el('heading', txt(''))), sel([0, 0], 0))[0]).toBe('paragraph')
  })

  it('without an upload option there is no image item', () => {
    const plugins = [paragraph, blockquote, image]
    expect(itemsAt(doc(p(txt(''))), sel([0, 0], 0), plugins)).toEqual(['blockquote'])
  })

  it('no Quote inside a quote; no Bulleted list inside a bullet list (other lists stay)', () => {
    expect(itemsAt(doc(el('blockquote', p(txt('')))), sel([0, 0, 0], 0))).not.toContain('blockquote')
    const inList = itemsAt(doc(el('bulletList', el('listItem', p(txt(''))))), sel([0, 0, 0, 0], 0))
    expect(inList).not.toContain('bulletList')
    expect(inList).toContain('orderedList')
  })

  it("only the items that apply in a list item's first paragraph and in a toggle summary", () => {
    const inItem = itemsAt(doc(el('bulletList', el('listItem', p(txt(''))))), sel([0, 0, 0, 0], 0))
    // Each listed item's command runs there (can()), and every hidden one does not.
    const check = (content: Doc, caret: ReturnType<typeof sel>, listed: string[]) => {
      const editor = createTestEditor({ plugins: all(), doc: content, selection: caret }) as AnyEditor
      const can = editor.can() as unknown as Record<string, (...a: unknown[]) => boolean>
      const quoteOk = can.toggleBlockquote!()
      expect(listed.includes('blockquote')).toBe(quoteOk && !editor.isActive('blockquote'))
      expect(listed.includes('codeBlock')).toBe(can.setCodeBlock!())
    }
    check(doc(el('bulletList', el('listItem', p(txt(''))))), sel([0, 0, 0, 0], 0), inItem)
    const summaryDoc = doc(el('toggle', el('toggleSummary', txt('')), el('toggleBody', p(txt('')))))
    const inSummary = itemsAt(summaryDoc, sel([0, 0, 0], 0))
    check(summaryDoc, sel([0, 0, 0], 0), inSummary)
    // A summary holds inline content: no quote and no list there (the code block plugin's own
    // command does apply in a summary, so `can()` lists it).
    for (const id of ['blockquote', 'bulletList', 'orderedList', 'taskList']) expect(inSummary).not.toContain(id)
  })

  /** Runs default item `id` through the menu: types `/` + query, then selects it. Returns the menu's ids too. */
  function runDefault(plugins: AnyPlugin[], id: string, query = '') {
    const t = setup(undefined, { items: ({ editor }) => defaultSlashItems(editor) }, plugins)
    t.type(`/${query}`)
    const listed = ids(t.state().items)
    const index = listed.indexOf(id)
    expect(index).toBeGreaterThanOrEqual(0)
    expect(t.commands.selectSlashItem!(index)).toBe(true)
    return { ...t, listed }
  }

  it.each([
    ['blockquote', doc(el('blockquote', p(txt(''))))],
    ['codeBlock', doc(el('codeBlock', { language: 'plaintext' }, txt('')))],
    ['bulletList', doc(el('bulletList', el('listItem', p(txt('')))))],
    ['orderedList', doc(el('orderedList', { start: 1 }, el('listItem', p(txt('')))))],
    ['taskList', doc(el('taskList', el('taskItem', { checked: false }, p(txt('')))))],
  ])('%s runs its command after deleting /query, one undo step', (id, expected) => {
    const t = runDefault([], id)
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(expected))
    t.commands.undo!()
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(p(txt('/')))))
  })

  it('table inserts a 3×3 table with a header row; one undo restores /tab', () => {
    const t = runDefault(tablePlugins as unknown as AnyPlugin[], 'table', 'tab')
    const table = t.editor.getJSON().children.find((b) => b.type === 'table') as ElementNode
    expect(table.children).toHaveLength(3)
    expect((table.children![0] as ElementNode).children!.map((c) => (c as ElementNode).type)).toEqual(['tableHeader', 'tableHeader', 'tableHeader'])
    expect(textOf(t.editor.state.doc)).not.toContain('/')
    t.commands.undo!()
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(p(txt('/tab')))))
  })

  it('toggle wraps the emptied paragraph in a toggle; one undo restores /tog', () => {
    const t = runDefault(togglePlugins as unknown as AnyPlugin[], 'toggle', 'tog')
    expect(t.editor.state.doc.children.map((b) => b.type)).toEqual(['toggle'])
    // An empty summary and an empty body paragraph.
    expect(textOf(t.editor.state.doc)).toBe('|')
    t.commands.undo!()
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(p(txt('/tog')))))
  })

  it('image (async, imperative) keeps the /query deletion as its own undo step and opens a file picker', () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    const t = runDefault([image.configure({ upload: async () => 'https://x/y.png' })], 'image', 'ima')
    expect(click).toHaveBeenCalledTimes(1)
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(p(txt('')))))
    t.commands.undo!()
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(p(txt('/ima')))))
  })

  it('a default item is one tr: the /query deletion and its command, dispatched once', () => {
    const t = setup(undefined, { items: ({ editor }) => defaultSlashItems(editor) })
    t.type('/quo')
    const docTrs: Transaction[] = []
    t.editor.on('transaction', ({ tr }) => {
      if (tr.docChanged) docTrs.push(tr)
    })
    t.key('Enter')
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(el('blockquote', p(txt(''))))))
    expect(docTrs).toHaveLength(1)
    expect(docTrs[0]!.meta.appendedTo).toBeUndefined()
  })

  it('a failing default item leaves /query, the menu open, and no redo entry', () => {
    // Vetoes an empty quote only: `can()` (run while `/quo` is still there) lists Quote, the real run fails.
    const veto = definePlugin({
      name: 'noEmptyQuotes',
      filterTransaction: (tr) => !tr.doc.children.some((b) => b.type === 'blockquote' && textOf(b) === ''),
    })
    const t = setup(undefined, { items: ({ editor }) => defaultSlashItems(editor) }, [veto])
    t.type('/quo')
    expect(ids(t.state().items)).toEqual(['blockquote'])
    expect(t.key('Enter').defaultPrevented).toBe(true)
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(p(txt('/quo')))))
    expect(t.editor.state.selection).toEqual(sel([0, 0], 4))
    expect(t.state().open).toBe(true)
    expect(t.commands.selectSlashItem!(0)).toBe(false)
    expect((t.editor.can() as unknown as Record<string, () => boolean>).redo!()).toBe(false)
    t.commands.undo!()
    expect(stripIds(t.editor.state.doc)).toEqual(stripIds(doc(p(txt('')))))
  })

  it('divider and button are referenced by name, guarded by can()', () => {
    const t = runDefault([divider, button], 'divider')
    // `insertButton` exists but cannot apply: not listed.
    expect(t.listed).toContain('divider')
    expect(t.listed).not.toContain('button')
    expect(t.editor.state.doc.children.map((b) => b.type)).toContain('divider')
  })
})

describe('slash menu and mention: one popup at a time', () => {
  it('never opens both, whichever trigger comes first', () => {
    const fetchUsers = vi.fn(() => new Promise<never>(() => {}))
    const { items } = recordingItems()
    const { state, type, editor } = setup(undefined, { items }, [mention.configure({ fetchUsers })])
    const mentionOpen = () => editor.getPluginState<MentionState>('mention').open
    type('@a/b')
    expect([mentionOpen(), state().open]).toEqual([true, false])
    type(' /a@b')
    expect([mentionOpen(), state().open]).toEqual([false, true])
    type(' @')
    expect([mentionOpen(), state().open]).toEqual([true, false])
  })
})
