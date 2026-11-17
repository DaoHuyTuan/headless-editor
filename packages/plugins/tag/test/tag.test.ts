// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSelection, definePlugin, type Doc, type ElementNode, type Node } from '@penline/core'
import { serializeForClipboard } from '@penline/core/internal'
import { createTestEditor, doc, el, sel, txt } from '@penline/core/testing'
import { codeBlock } from '@penline/code-block'
import { mention, type MentionState } from '@penline/mention'
import { paragraph } from '@penline/paragraph'
import { isSafeTagColor, tag, TAG_COLOR_FUNC, TAG_COLORS, type TagItem, type TagState } from '../src/index'

interface Request {
  query: string
  resolve: (items: TagItem[]) => void
  reject: (e: unknown) => void
}

const code = definePlugin({ name: 'code', node: { kind: 'block', content: 'text' } })
const p = (...children: Node[]) => el('paragraph', ...children)
const flush = () => new Promise<void>((r) => setTimeout(r, 0))

const bug: TagItem = { id: 't1', label: 'bug', color: 'red' }
const build: TagItem = { id: 't2', label: 'build' }
const docs: TagItem = { id: 't3', label: 'docs', color: '#0a7' }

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

type TagOpts = Partial<Parameters<typeof tag.configure>[0]>

function setup(content: Doc = doc(p(txt(''))), opts: TagOpts = {}, { withMention = false } = {}) {
  const requests: Request[] = []
  const items = vi.fn(
    (query: string) =>
      new Promise<TagItem[]>((resolve, reject) => {
        requests.push({ query, resolve, reject })
      }),
  )
  const onCreate = vi.fn()
  const mentionRequests: string[] = []
  const extra = withMention
    ? [
        mention.configure({
          fetchUsers: (q: string) => {
            mentionRequests.push(q)
            return new Promise(() => {})
          },
        }),
      ]
    : []
  const editor = createTestEditor({
    plugins: [paragraph, code, ...extra, tag.configure({ items, onCreate, ...opts })],
    doc: content,
    selection: sel([0, 0], 0),
  })
  const root = document.createElement('div')
  document.body.appendChild(root)
  editor.mount(root)
  editor.view!.focus()
  const state = () => editor.getPluginState<TagState>('tag')
  const type = (text: string) => {
    for (const ch of text)
      root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: ch }))
  }
  const key = (k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init })
    root.dispatchEvent(e)
    return e
  }
  const last = () => requests[requests.length - 1]!
  return { editor, root, state, type, key, requests, last, items, onCreate, mentionRequests }
}

const blockKids = (d: Doc, i = 0) => (d.children[i] as ElementNode).children ?? []
/** The block's children as `text` / `[#label]` strings. */
const inline = (d: Doc, i = 0) => blockKids(d, i).map((n) => ('text' in n ? n.text : `[#${(n as ElementNode).data.label}]`))
const tagNode = (d: Doc, i = 0) => blockKids(d, i).find((n): n is ElementNode => 'type' in n && n.type === 'tag')

describe('tag suggestion: opening and fetching', () => {
  it('typing #bu opens the popup with query bu and asks items for each query', () => {
    const { state, type, items } = setup()
    type('#bu')
    expect(state()).toMatchObject({ open: true, query: 'bu', items: [], index: 0, pending: true, create: null })
    expect(state().range).toEqual({ start: { path: [0, 0], offset: 0 }, end: { path: [0, 0], offset: 3 } })
    expect(items.mock.calls.map((c) => c[0])).toEqual(['', 'b', 'bu'])
  })

  it('results of the current query fill items', async () => {
    const { state, type, last } = setup()
    type('#bu')
    last().resolve([bug, build])
    await flush()
    expect(state()).toMatchObject({ items: [bug, build], pending: false })
  })

  it('does not open in the middle of a word (a # inside text such as C#)', () => {
    const { state, type, items } = setup()
    type('C#x')
    expect(state().open).toBe(false)
    expect(items).not.toHaveBeenCalled()
  })

  it('opens at the start of a line: there is no heading input rule on #', () => {
    const { state, type, editor } = setup()
    type('# ')
    // A space ends the query: the popup closes and the text stays plain text in a paragraph.
    expect(state().open).toBe(false)
    expect(editor.getJSON().children[0]).toMatchObject({ type: 'paragraph' })
    expect(inline(editor.getJSON())).toEqual(['# '])
  })

  it('does not open inside a text-only block (code block)', () => {
    const { state, type, items } = setup(doc(el('code', txt(''))))
    type('#bu')
    expect(state().open).toBe(false)
    expect(items).not.toHaveBeenCalled()
  })

  it('a custom trigger works', () => {
    const { state, type } = setup(undefined, { trigger: '+' })
    type('#a +bu')
    expect(state()).toMatchObject({ open: true, query: 'bu' })
  })

  it('decorates the open trigger range with penline-tag-query', () => {
    const { root, type } = setup()
    type('#bu')
    expect(root.querySelector('.penline-tag-query')?.textContent).toBe('#bu')
  })

  it('without items, the popup offers only the create entry', () => {
    const { editor, root } = setup(undefined, { items: undefined })
    const state = () => editor.getPluginState<TagState>('tag')
    for (const ch of '#new')
      root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: ch }))
    expect(state()).toMatchObject({ open: true, query: 'new', items: [], pending: false, create: 'new' })
  })

  it('without items and with allowCreate false, typing the trigger opens nothing', () => {
    const { editor, root } = setup(undefined, { items: undefined, allowCreate: false })
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: '#' }))
    expect(editor.getPluginState<TagState>('tag').open).toBe(false)
  })
})

describe('tag suggestion: keyboard', () => {
  it('ArrowDown/ArrowUp move the index; Enter inserts the tag plus a space and closes', async () => {
    const { editor, state, type, key, last } = setup()
    type('#bu')
    last().resolve([bug, build])
    await flush()
    // Entries: bug, build, then "Create #bu" (no item is labelled bu).
    expect(key('ArrowDown').defaultPrevented).toBe(true)
    expect(state().index).toBe(1)
    key('ArrowUp')
    key('ArrowUp')
    expect(state().index).toBe(2)
    key('ArrowDown')
    key('ArrowDown')
    expect(state().index).toBe(1)
    expect(key('Enter').defaultPrevented).toBe(true)
    expect(state().open).toBe(false)
    expect(inline(editor.getJSON())).toEqual(['', '[#build]', ' '])
    expect(tagNode(editor.getJSON())!.data).toEqual({ id: 't2', label: 'build' })
    expect(editor.state.selection).toEqual(sel([0, 2], 1))
  })

  it('Tab accepts the highlighted item too', async () => {
    const { editor, type, key, last } = setup()
    type('#bu')
    last().resolve([bug, build])
    await flush()
    expect(key('Tab').defaultPrevented).toBe(true)
    expect(tagNode(editor.getJSON())!.data).toEqual({ id: 't1', label: 'bug', color: 'red' })
  })

  it('Esc closes; typing more does not reopen until a new #', async () => {
    const { state, type, key, items } = setup()
    type('#bu')
    expect(key('Escape').defaultPrevented).toBe(true)
    expect(state().open).toBe(false)
    type('g')
    expect(state().open).toBe(false)
    expect(items).toHaveBeenCalledTimes(3)
    type(' #')
    expect(state().open).toBe(true)
  })

  it('with the popup closed, Tab, arrows and Enter are left alone', () => {
    const { key } = setup()
    expect(key('Tab').defaultPrevented).toBe(false)
    expect(key('ArrowDown').defaultPrevented).toBe(false)
    expect(key('Enter').defaultPrevented).toBe(false)
  })

  it('while results are pending, Enter goes to the editor; Tab and the arrows are captured as no-ops', () => {
    const { editor, type, key } = setup()
    type('#bu')
    const before = editor.getJSON()
    expect(key('Enter').defaultPrevented).toBe(false)
    expect(key('Tab').defaultPrevented).toBe(true)
    expect(key('ArrowDown').defaultPrevented).toBe(true)
    expect(editor.getJSON()).toEqual(before)
  })

  it('#42 then Enter (only the create entry): nothing is highlighted, Enter splits the block', async () => {
    const { editor, root, state, type, key, last, onCreate } = setup()
    type('#42')
    last().resolve([])
    await flush()
    expect(state()).toMatchObject({ open: true, items: [], create: '42', index: -1 })
    expect(key('Enter').defaultPrevented).toBe(false)
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' }))
    expect(editor.getJSON().children).toHaveLength(2)
    expect(inline(editor.getJSON())).toEqual(['#42'])
    expect(onCreate).not.toHaveBeenCalled()
    expect(state().open).toBe(false)
  })

  it('# alone then Enter goes to the editor even with items', async () => {
    const { editor, root, state, type, key, last } = setup()
    type('#')
    last().resolve([bug, build])
    await flush()
    expect(state()).toMatchObject({ open: true, index: 0, create: null })
    expect(key('Enter').defaultPrevented).toBe(false)
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' }))
    expect(editor.getJSON().children).toHaveLength(2)
    expect(tagNode(editor.getJSON())).toBeUndefined()
  })

  it('# alone then Tab accepts the highlighted item', async () => {
    const { editor, type, key, last } = setup()
    type('#')
    last().resolve([bug, build])
    await flush()
    expect(key('Tab').defaultPrevented).toBe(true)
    expect(tagNode(editor.getJSON())!.data).toMatchObject({ label: 'bug' })
  })

  it('once resolved with no entry (allowCreate false), the keys are released', async () => {
    const { type, key, last, state } = setup(undefined, { allowCreate: false })
    type('#zz')
    last().resolve([])
    await flush()
    expect(state()).toMatchObject({ open: true, items: [], create: null, pending: false })
    expect(key('Enter').defaultPrevented).toBe(false)
    expect(key('Tab').defaultPrevented).toBe(false)
  })

  it('modified keys and keys during composition are not taken', async () => {
    const { type, key, last } = setup()
    type('#bu')
    last().resolve([bug])
    await flush()
    expect(key('Tab', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(key('Enter', { isComposing: true }).defaultPrevented).toBe(false)
  })

  it('an insertParagraph intent while open with entries accepts', async () => {
    const { editor, root, type, last } = setup()
    type('#bu')
    last().resolve([bug])
    await flush()
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' }))
    expect(inline(editor.getJSON())).toEqual(['', '[#bug]', ' '])
    expect(editor.getJSON().children).toHaveLength(1)
  })

  it('an insertParagraph intent with only the create entry (not highlighted) splits the block', async () => {
    const { editor, root, type, last } = setup()
    type('#42')
    last().resolve([])
    await flush()
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' }))
    expect(editor.getJSON().children).toHaveLength(2)
    expect(tagNode(editor.getJSON())).toBeUndefined()
  })

  it('an insertParagraph intent while pending splits the block', () => {
    const { editor, root, type } = setup()
    type('#bu')
    root.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' }))
    expect(editor.getJSON().children).toHaveLength(2)
  })
})

describe('tag suggestion: creating a tag', () => {
  it('offers "create" when no item has the query as its label', async () => {
    const { state, type, last } = setup()
    type('#bu')
    last().resolve([bug, build])
    await flush()
    expect(state().create).toBe('bu')
  })

  it('does not offer "create" when an item has the query as its label (case-insensitive)', async () => {
    const { state, type, last } = setup()
    type('#Bug')
    last().resolve([bug])
    await flush()
    expect(state().create).toBeNull()
  })

  it('does not offer "create" for an empty query, nor with allowCreate false', async () => {
    const a = setup()
    a.type('#')
    a.last().resolve([])
    await flush()
    expect(a.state().create).toBeNull()
    document.body.replaceChildren()
    const b = setup(undefined, { allowCreate: false })
    b.type('#bu')
    b.last().resolve([])
    await flush()
    expect(b.state().create).toBeNull()
  })

  it('the create entry comes last; accepting it inserts a label-only tag and calls onCreate once', async () => {
    const { editor, state, type, key, last, onCreate } = setup()
    type('#urgent')
    last().resolve([])
    await flush()
    // The only entry is not highlighted by default: ArrowDown highlights it, then Enter accepts.
    expect(state()).toMatchObject({ items: [], create: 'urgent', index: -1 })
    key('ArrowDown')
    expect(state().index).toBe(0)
    expect(key('Enter').defaultPrevented).toBe(true)
    expect(inline(editor.getJSON())).toEqual(['', '[#urgent]', ' '])
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'urgent' })
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate).toHaveBeenCalledWith('urgent')
  })

  it('Tab accepts the create entry when it is the only one, even not highlighted', async () => {
    const { editor, type, key, last, onCreate } = setup()
    type('#urgent')
    last().resolve([])
    await flush()
    expect(key('Tab').defaultPrevented).toBe(true)
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'urgent' })
    expect(onCreate).toHaveBeenCalledWith('urgent')
  })

  it('ArrowUp from no highlight goes to the last entry', async () => {
    const { state, type, key, last } = setup()
    type('#urgent')
    last().resolve([])
    await flush()
    key('ArrowUp')
    expect(state().index).toBe(0)
  })

  it('the exact-match check compares trimmed, NFC-normalized, lowercased labels', async () => {
    const { state, type, last } = setup()
    // Query typed decomposed (NFD): "cafe" + combining acute; the item is precomposed and padded.
    type('#café')
    last().resolve([{ label: ' CAFÉ ' }])
    await flush()
    expect(state().create).toBeNull()
  })

  it('trailing punctuation is stripped from a created label', async () => {
    const { editor, state, type, key, last, onCreate } = setup()
    type('#urgent!).')
    last().resolve([])
    await flush()
    expect(state().create).toBe('urgent')
    key('Tab')
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'urgent' })
    expect(onCreate).toHaveBeenCalledWith('urgent')
  })

  it('an item matching the query without its trailing punctuation means no create entry', async () => {
    const { state, type, last } = setup()
    type('#bug,')
    last().resolve([bug])
    await flush()
    expect(state().create).toBeNull()
  })

  it('a query of punctuation only offers no create entry', async () => {
    const { state, type, last } = setup()
    type('#?!')
    last().resolve([])
    await flush()
    expect(state().create).toBeNull()
  })

  it('createTag strips trailing punctuation and NFC-normalizes', () => {
    const { editor, onCreate } = setup(doc(p(txt('hi'))))
    expect(editor.commands.createTag(' café; ')).toBe(true)
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'café' })
    expect(onCreate).toHaveBeenCalledWith('café')
    expect(editor.commands.createTag('...')).toBe(false)
  })

  it('the create entry is reached with the arrows after the items', async () => {
    const { editor, state, type, key, last, onCreate } = setup()
    type('#bu')
    last().resolve([bug])
    await flush()
    key('ArrowDown')
    expect(state().index).toBe(1)
    key('ArrowDown')
    expect(state().index).toBe(0)
    key('ArrowUp')
    key('Enter')
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'bu' })
    expect(onCreate).toHaveBeenCalledWith('bu')
  })

  it('onCreate is not called by can(), nor again by undo and redo', async () => {
    const { editor, type, last, onCreate } = setup()
    type('#new')
    last().resolve([])
    await flush()
    expect(editor.can().acceptSuggestion()).toBe(true)
    expect(editor.can().createTag('x')).toBe(true)
    expect(onCreate).not.toHaveBeenCalled()
    editor.commands.acceptSuggestion()
    expect(onCreate).toHaveBeenCalledTimes(1)
    editor.commands.undo()
    editor.commands.redo()
    expect(onCreate).toHaveBeenCalledTimes(1)
  })

  it('a throwing onCreate is reported and does not undo the insert', async () => {
    const { editor, type, last } = setup(undefined, {
      onCreate: () => {
        throw new Error('boom')
      },
    })
    type('#new')
    last().resolve([])
    await flush()
    editor.commands.acceptSuggestion()
    expect(inline(editor.getJSON())).toEqual(['', '[#new]', ' '])
    expect(errors).toHaveBeenCalledTimes(1)
    errors.mockClear()
  })

  it('createTag with a blank label is false and inserts nothing', () => {
    const { editor, onCreate } = setup(doc(p(txt('hi'))))
    expect(editor.commands.createTag('  ')).toBe(false)
    expect(inline(editor.getJSON())).toEqual(['hi'])
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('createTag without an open popup inserts at the caret and calls onCreate', () => {
    const { editor, onCreate } = setup(doc(p(txt('hi'))))
    expect(editor.commands.createTag('idea')).toBe(true)
    expect(inline(editor.getJSON())).toEqual(['', '[#idea]', ' hi'])
    expect(onCreate).toHaveBeenCalledWith('idea')
  })
})

describe('tag suggestion: races and closing', () => {
  it('a stale response is ignored', async () => {
    const { state, type, requests } = setup()
    type('#bu')
    requests[2]!.resolve([bug])
    requests[1]!.resolve([build, docs])
    await flush()
    expect(state().items).toEqual([bug])
  })

  it('results arriving after Esc keep the popup closed', async () => {
    const { state, type, key, last } = setup()
    type('#bu')
    key('Escape')
    last().resolve([bug])
    await flush()
    expect(state().open).toBe(false)
  })

  it('a rejected request closes the popup quietly', async () => {
    const { state, type, last } = setup()
    type('#bu')
    last().reject(new Error('net'))
    await flush()
    expect(state().open).toBe(false)
  })

  it('blur closes the popup', () => {
    const { editor, state, type } = setup()
    type('#bu')
    editor.view!.root.blur()
    expect(state().open).toBe(false)
  })
})

describe('tag history', () => {
  it('inserting a tag is one undo step that restores the trigger text', async () => {
    const { editor, type, key, last } = setup()
    type('#bu')
    last().resolve([bug])
    await flush()
    key('Enter')
    editor.commands.undo()
    expect(inline(editor.getJSON())).toEqual(['#bu'])
    editor.commands.redo()
    expect(inline(editor.getJSON())).toEqual(['', '[#bug]', ' '])
  })
})

describe('tag commands', () => {
  it('insertTag without an open popup inserts at the caret', () => {
    const { editor } = setup(doc(p(txt('hi'))))
    expect(editor.commands.insertTag(docs)).toBe(true)
    expect(tagNode(editor.getJSON())!.data).toEqual({ id: 't3', label: 'docs', color: '#0a7' })
  })

  it('insertTag drops an unsafe color and keeps the tag', () => {
    const { editor } = setup(doc(p(txt('hi'))))
    expect(editor.commands.insertTag({ label: 'x', color: 'red;background:url(x)' })).toBe(true)
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'x' })
  })

  it('insertTag returns false in a text-only block and inserts nothing', () => {
    const { editor } = setup(doc(el('code', txt('x'))))
    expect(editor.commands.insertTag(bug)).toBe(false)
    expect(editor.getJSON().children[0]).toMatchObject({ children: [{ text: 'x' }] })
  })

  it('closeSuggestion / moveSuggestion / acceptSuggestion are false when closed', () => {
    const { editor } = setup()
    expect(editor.commands.closeSuggestion()).toBe(false)
    expect(editor.commands.moveSuggestion(1)).toBe(false)
    expect(editor.commands.acceptSuggestion()).toBe(false)
  })
})

describe('tag with several ranges', () => {
  const at = (path: number[], offset: number) => ({ anchor: { path, offset }, focus: { path, offset } })

  it('accept replaces the trigger at every caret with the same #query; others are untouched', async () => {
    const { editor, last } = setup(doc(p(txt('#bu')), p(txt('#bu')), p(txt('#ab'))))
    const tr = editor.createTransaction()
    tr.setSelection(createSelection([at([0, 0], 3), at([1, 0], 3), at([2, 0], 3)], 0))
    editor.dispatch(tr)
    last().resolve([bug])
    await flush()
    expect(editor.commands.acceptSuggestion()).toBe(true)
    const d = editor.getJSON()
    expect(inline(d, 0)).toEqual(['', '[#bug]', ' '])
    expect(inline(d, 1)).toEqual(['', '[#bug]', ' '])
    expect(inline(d, 2)).toEqual(['#ab'])
    const ids = [tagNode(d, 0)!.id, tagNode(d, 1)!.id]
    expect(new Set(ids).size).toBe(2)
    editor.commands.undo()
    expect(inline(editor.getJSON(), 0)).toEqual(['#bu'])
    expect(editor.state.selection!.ranges).toHaveLength(3)
  })
})

describe('tag HTML and text', () => {
  const html = '<p>hi <span data-penline-tag="" data-id="t1" data-color="red">#bug</span> there</p>'

  it('parses and renders round-trip', () => {
    const { editor } = setup()
    editor.setContent(html)
    expect(blockKids(editor.getJSON())[1]).toMatchObject({ type: 'tag', data: { id: 't1', label: 'bug', color: 'red' } })
    expect(editor.getHTML()).toBe(html)
  })

  it('a span with only a label parses as a label-only tag', () => {
    const { editor } = setup()
    editor.setContent('<p><span data-penline-tag>#idea</span></p>')
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'idea' })
    expect(editor.getHTML()).toBe('<p><span data-penline-tag="">#idea</span></p>')
  })

  it('an unsafe pasted color is dropped; an empty label drops the tag', () => {
    const { editor } = setup()
    editor.setContent('<p><span data-penline-tag data-color="url(javascript:x)">#a</span><span data-penline-tag>#</span></p>')
    const tags = blockKids(editor.getJSON()).filter((n) => 'type' in n && n.type === 'tag')
    expect(tags.map((t) => (t as ElementNode).data)).toEqual([{ label: 'a' }])
  })

  it('other spans are left to the other rules', () => {
    const { editor } = setup()
    editor.setContent('<p><span>#plain</span></p>')
    expect(inline(editor.getJSON())).toEqual(['#plain'])
  })

  it('merges HTMLAttributes; data-driven attributes win', () => {
    const { editor } = setup(undefined, { HTMLAttributes: { class: 'chip', 'data-color': 'evil' } })
    editor.setContent(html)
    expect(editor.getHTML()).toContain('<span class="chip" data-color="red" data-penline-tag="" data-id="t1">#bug</span>')
  })

  it('renderText is #label, whatever the trigger (one format for HTML, text and the view)', () => {
    const node: ElementNode = { id: 'x', type: 'tag', data: { label: 'bug' }, children: [] }
    const defaults = tag.spec.options!
    expect(tag.spec.renderText!(node, { options: defaults })).toBe('#bug')
    expect(tag.spec.renderText!(node, { options: { ...defaults, trigger: '+' } })).toBe('#bug')
  })

  it('with a custom trigger, HTML still renders and parses #label', () => {
    const { editor } = setup(undefined, { trigger: '+' })
    editor.setContent(html)
    expect(tagNode(editor.getJSON())!.data).toMatchObject({ label: 'bug' })
    expect(editor.getHTML()).toBe(html)
  })

  it('the parsed label is trimmed before the # is stripped', () => {
    const { editor } = setup()
    editor.setContent('<p><span data-penline-tag="">  #idea </span></p>')
    expect(tagNode(editor.getJSON())!.data).toEqual({ label: 'idea' })
  })

  it('the text/plain clipboard flavor keeps a tag as #label', () => {
    const { editor } = setup()
    editor.setContent(html)
    const end = { path: [0, 2], offset: 6 }
    expect(serializeForClipboard(editor, { start: { path: [0, 0], offset: 0 }, end }).text).toBe('hi #bug there')
  })

  it('a tag inserted into a text-only block becomes its #label text (normalize rule 8)', () => {
    const { editor } = setup(doc(el('code', txt('hi x'))))
    const tr = editor.createTransaction()
    tr.insertNode([0, 1], { id: 'g', type: 'tag', data: { label: 'bug' }, children: [] })
    editor.dispatch(tr)
    expect(editor.getJSON().children[0]).toMatchObject({ type: 'code' })
    expect(inline(editor.getJSON())).toEqual(['hi x#bug'])
  })

  it('turning a paragraph with a tag into a code block keeps #label', () => {
    const editor = createTestEditor({
      plugins: [paragraph, codeBlock, tag],
      doc: doc(p(txt('hi '), el('tag', { label: 'bug' }), txt(' x'))),
      selection: sel([0, 0], 0),
    })
    expect(editor.commands.setCodeBlock()).toBe(true)
    expect(editor.getJSON().children[0]).toMatchObject({ type: 'codeBlock', children: [{ text: 'hi #bug x' }] })
  })
})

describe('tag colors', () => {
  it.each(['red', 'gray', '#abc', '#abcd', '#aabbcc', '#aabbccdd', 'rgb(1, 2, 3)', 'rgba(1 2 3 / 50%)', 'hsl(120deg 50% 40%)'])(
    '%s is safe',
    (c) => expect(isSafeTagColor(c)).toBe(true),
  )
  it.each(['', 'reddish', 'url(x)', 'red;x:y', 'expression(1)', 'rgb(1,2,3);', '#ggg', 'var(--x)', 'rgb(calc(1))'])(
    '%s is rejected',
    (c) => expect(isSafeTagColor(c)).toBe(false),
  )
  it.each(['rgb(1 2 3 4)', 'hsl(1,2%,3%,0.5)'])('%s (four components) is safe', (c) => expect(isSafeTagColor(c)).toBe(true))
  it.each(['rgb(1)', 'rgb(1 2)', 'rgb(1 2 3 4 5)', 'rgb(12)', 'rgb(1.2.3)'])('%s (wrong arity) is rejected', (c) =>
    expect(isSafeTagColor(c)).toBe(false),
  )
  it('a color longer than 64 characters is rejected', () => {
    expect(isSafeTagColor(`rgb(${'1'.repeat(30)} ${'2'.repeat(30)} 3)`)).toBe(false)
  })
  it.each([
    ['digits', `rgb(${'1'.repeat(10000)}x`],
    ['digits and dots', `rgb(${'1.'.repeat(5000)}x`],
    ['separators', `rgb(1${' ,'.repeat(5000)}x`],
    ['hex', `#${'a'.repeat(10000)}`],
  ])('an adversarial 10k-character string (%s) is rejected fast', (_name, c) => {
    const start = performance.now()
    expect(isSafeTagColor(c)).toBe(false)
    expect(performance.now() - start).toBeLessThan(50)
  })
  it('the FUNC grammar alone (no length cap) is linear on an adversarial string', () => {
    const start = performance.now()
    expect(TAG_COLOR_FUNC.test(`rgb(${'1'.repeat(10000)}x`)).toBe(false)
    expect(TAG_COLOR_FUNC.test(`rgb(1${' 1'.repeat(5000)}x`)).toBe(false)
    expect(performance.now() - start).toBeLessThan(50)
  })
  it('the palette is documented as TAG_COLORS', () => {
    expect(TAG_COLORS).toEqual(['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'])
  })
})

describe('tag and mention together', () => {
  it.each(['@a#b', '#a@b', '@#', '#@', '@a #b', '#a @b'])('typing %s opens at most one popup', (text) => {
    const { editor, type } = setup(undefined, {}, { withMention: true })
    type(text)
    const tagOpen = editor.getPluginState<TagState>('tag').open
    const mentionOpen = editor.getPluginState<MentionState>('mention').open
    expect(Number(tagOpen) + Number(mentionOpen)).toBe(1)
  })

  it('with the same trigger, one popup opens, and Esc on it does not open the other', () => {
    const { editor, type, key } = setup(undefined, { trigger: '@' }, { withMention: true })
    const open = () => [editor.getPluginState<MentionState>('mention').open, editor.getPluginState<TagState>('tag').open]
    type('@')
    expect(open()).toEqual([true, false])
    key('Escape')
    type('b')
    expect(open()).toEqual([false, false])
    type(' @')
    expect(open()).toEqual([true, false])
  })

  it('a key goes to the open popup only', async () => {
    const { editor, type, key, last } = setup(undefined, {}, { withMention: true })
    type('#bu')
    last().resolve([bug])
    await flush()
    key('Enter')
    expect(inline(editor.getJSON())).toEqual(['', '[#bug]', ' '])
    expect(editor.getPluginState<MentionState>('mention').open).toBe(false)
  })
})
