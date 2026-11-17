// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { createTestEditor, doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { createSelection, definePlugin, type Doc, type Mark, type Selection } from '@penline/core'
import { bold } from '@penline/bold'
import { paragraph } from '@penline/paragraph'
import { link, linkAt, safeHref } from '../src/index'

const L = (href: string, extra: Record<string, string> = {}): Mark => ({ type: 'link', data: { href, ...extra } })
const p = (...children: ReturnType<typeof txt>[]) => el('paragraph', ...children)
// A text-only block (like a code block): no marks allowed.
const code = definePlugin({ name: 'code', node: { kind: 'block', content: 'text' } })
const plugins = [paragraph, bold, code, link] as const
const setup = (content: Doc, selection?: Selection) => createTestEditor({ plugins, doc: content, selection })
const json = (ed: { getJSON(): Doc }) => stripIds(ed.getJSON())
const range = (from: number, to: number, path = [0, 0]) => ({ anchor: { path, offset: from }, focus: { path, offset: to } })

const type = (ed: ReturnType<typeof setup>, text: string) => {
  for (const ch of text) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
}
const paste = (ed: ReturnType<typeof setup>, flavors: Record<string, string>) =>
  ed.handleIntent({
    inputType: 'insertFromPaste',
    data: null,
    range: null,
    dataTransfer: { getData: (t: string) => flavors[t] ?? '', types: Object.keys(flavors), files: [] } as unknown as DataTransfer,
  })

describe('safeHref', () => {
  it.each([
    ['https://a.com', true],
    ['http://a.com/x?y#z', true],
    ['mailto:a@b.c', true],
    ['tel:+123', true],
    ['/relative/path', true],
    ['page.html', true],
    ['#anchor', true],
    ['javascript:alert(1)', false],
    ['JaVaScRiPt:alert(1)', false],
    [' \tjava\nscript:alert(1)', false],
    ['data:text/html,<b>x</b>', false],
    ['vbscript:x', false],
    ['file:///etc/passwd', false],
    ['', false],
    ['   ', false],
  ])('%j → %s', (url, ok) => {
    expect(safeHref(url) !== null).toBe(ok)
  })
})

describe('schema and HTML', () => {
  it('renders <a> with rel, title and target; HTMLAttributes merged first', () => {
    const ed = createTestEditor({
      plugins: [paragraph, link.configure({ HTMLAttributes: { class: 'lnk', href: 'https://evil.example' } })],
      doc: doc(p(txt('go', L('https://a.com', { title: 'A', target: '_blank' })))),
    })
    expect(ed.getHTML()).toBe(
      '<p><a class="lnk" href="https://a.com" data-penline-link="" title="A" target="_blank" rel="noopener noreferrer nofollow">go</a></p>',
    )
  })

  it('a _blank target always gets noopener, also with an overridden rel or an HTMLAttributes target', () => {
    const custom = createTestEditor({
      plugins: [paragraph, link.configure({ rel: 'nofollow' })],
      doc: doc(p(txt('a', L('/a', { target: '_blank' })), txt('b', L('/b')))),
    })
    expect(custom.getHTML()).toBe(
      '<p><a href="/a" data-penline-link="" target="_blank" rel="nofollow noopener">a</a><a href="/b" data-penline-link="" rel="nofollow">b</a></p>',
    )
    // An HTMLAttributes default target applies to links without one (no undefined key overrides it).
    const defaults = createTestEditor({
      plugins: [paragraph, link.configure({ rel: '', HTMLAttributes: { target: '_blank' } })],
      doc: doc(p(txt('a', L('/a')), txt('b', L('/b', { target: '_self' })))),
    })
    expect(defaults.getHTML()).toBe(
      '<p><a target="_blank" href="/a" data-penline-link="" rel="noopener">a</a><a target="_self" href="/b" data-penline-link="">b</a></p>',
    )
  })

  it('parses a[href] and keeps the text of an unsafe link without the mark', () => {
    const ed = createTestEditor({
      plugins,
      content: '<p><a href="https://a.com" title="T">a</a> <a href="javascript:alert(1)">b</a> <a>c</a></p>',
    })
    expect(json(ed)).toEqual(stripIds(doc(p(txt('a', L('https://a.com', { title: 'T' })), txt(' b c')))))
  })

  it('rejects unsafe data on load and in setMark', () => {
    const ed = setup(doc(p(txt('ab'))), sel([0, 0], 0, [0, 0], 2))
    expect(ed.commands.setMark('link', { href: 'javascript:alert(1)' })).toBe(false)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('ab')))))
  })

  it('a JSON doc with a javascript: href loads with the text kept and the link dropped', () => {
    const ed = createTestEditor({ plugins, doc: doc(p(txt('x', L('javascript:alert(1)')), txt('y', L('/ok')))) })
    expect(json(ed)).toEqual(stripIds(doc(p(txt('x'), txt('y', L('/ok'))))))
    expect(ed.getHTML()).not.toContain('javascript')
  })
})

describe('setLink / unsetLink / toggleLink', () => {
  it('setLink on a range links it; undo restores doc and selection', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    expect(ed.commands.setLink({ href: 'https://a.com' })).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('a'), txt('bc', L('https://a.com')), txt('d')))))
    ed.commands.undo()
    expect(json(ed)).toEqual(stripIds(doc(p(txt('abcd')))))
    expect(ed.state.selection).toEqual(sel([0, 0], 1, [0, 0], 3))
  })

  it('setLink rejects an unsafe href with no ops', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    expect(ed.can().setLink({ href: 'javascript:alert(1)' })).toBe(false)
    expect(ed.commands.setLink({ href: 'javascript:alert(1)' })).toBe(false)
    expect(ed.commands.setLink({ href: 'data:text/html,x' })).toBe(false)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('abcd')))))
  })

  it('setLink at a caret inside a link updates its whole extent (across other marks)', () => {
    const ed = setup(doc(p(txt('x '), txt('ab', L('https://a.com')), txt('cd', L('https://a.com'), 'bold'), txt(' y'))), sel([0, 1], 1))
    expect(ed.commands.setLink({ href: 'https://b.com' })).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('x '), txt('ab', L('https://b.com')), txt('cd', 'bold', L('https://b.com')), txt(' y')))))
  })

  it('setLink at a caret outside any link does nothing', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 2))
    expect(ed.can().setLink({ href: 'https://a.com' })).toBe(false)
    expect(ed.commands.setLink({ href: 'https://a.com' })).toBe(false)
  })

  it('setLink acts on every range', () => {
    const ed = setup(doc(p(txt('abcdef'))), createSelection([range(0, 1), range(4, 5)]))
    expect(ed.commands.setLink({ href: '/x' })).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('a', L('/x')), txt('bcd'), txt('e', L('/x')), txt('f')))))
    expect(ed.state.selection!.ranges).toHaveLength(2)
  })

  it('unsetLink at a caret removes the whole link; on a range only there', () => {
    const ed = setup(doc(p(txt('x '), txt('abcd', L('https://a.com')), txt(' y'))), sel([0, 1], 2))
    expect(ed.commands.unsetLink()).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('x abcd y')))))
    const ed2 = setup(doc(p(txt('abcd', L('https://a.com')))), sel([0, 0], 1, [0, 0], 3))
    expect(ed2.commands.unsetLink()).toBe(true)
    expect(json(ed2)).toEqual(stripIds(doc(p(txt('a', L('https://a.com')), txt('bc'), txt('d', L('https://a.com'))))))
  })

  it('unsetLink with no link around is false', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 2))
    expect(ed.can().unsetLink()).toBe(false)
  })

  it('toggleLink adds then removes', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 0, [0, 0], 4))
    expect(ed.commands.toggleLink({ href: 'https://a.com' })).toBe(true)
    expect(ed.isActive('link')).toBe(true)
    expect(ed.commands.toggleLink({ href: 'https://a.com' })).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('abcd')))))
  })

  it('insertLink inserts linked text at the caret; the caret after it is outside the link', () => {
    const ed = setup(doc(p(txt('ab'))), sel([0, 0], 1))
    expect(ed.commands.insertLink({ href: 'https://a.com' })).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('a'), txt('https://a.com', L('https://a.com')), txt('b')))))
    type(ed, 'x')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('a'), txt('https://a.com', L('https://a.com')), txt('xb')))))
    expect(ed.commands.insertLink({ href: 'javascript:x' }, 'bad')).toBe(false)
  })

  it('linkAt reads the link around the main caret, with its extent', () => {
    const ed = setup(doc(p(txt('x '), txt('ab', L('/a')), txt(' y'))), sel([0, 1], 1))
    expect(linkAt(ed.state)).toEqual({
      data: { href: '/a' },
      range: { start: { path: [0, 1], offset: 0 }, end: { path: [0, 1], offset: 2 } },
    })
    // At its end (offset 0 of the next text) the caret is still at the link.
    const at = setup(doc(p(txt('x '), txt('ab', L('/a')), txt(' y'))), sel([0, 2], 0))
    expect(linkAt(at.state)?.data).toEqual({ href: '/a' })
    expect(linkAt(setup(doc(p(txt('x '), txt('ab', L('/a')), txt(' y'))), sel([0, 2], 1)).state)).toBeNull()
  })
})

describe('non-inclusive ends', () => {
  it('typing at the end of a link does not extend it', () => {
    const ed = setup(doc(p(txt('ab', L('/a')))), sel([0, 0], 2))
    type(ed, 'cd')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('ab', L('/a')), txt('cd')))))
  })

  it('typing at the start of a link does not extend it', () => {
    const ed = setup(doc(p(txt('ab', L('/a')), txt(' z'))), sel([0, 0], 0))
    type(ed, 'x')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('x'), txt('ab', L('/a')), txt(' z')))))
  })

  it('typing inside a link extends it, and keeps the other marks at the end', () => {
    const ed = setup(doc(p(txt('ab', L('/a')))), sel([0, 0], 1))
    type(ed, 'x')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('axb', L('/a'))))))
    const b = setup(doc(p(txt('ab', 'bold', L('/a')))), sel([0, 0], 2))
    type(b, 'c')
    expect(json(b)).toEqual(stripIds(doc(p(txt('ab', 'bold', L('/a')), txt('c', 'bold')))))
  })

  it('Mod-b at the end of a link, then typing: bold text after the link, not in it', () => {
    const ed = setup(doc(p(txt('ab', L('/a')))), sel([0, 0], 2))
    expect(ed.commands.toggleMark('bold')).toBe(true)
    expect(ed.state.storedMarks).toEqual([{ type: 'bold', data: {} }])
    type(ed, 'cd')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('ab', L('/a')), txt('cd', 'bold')))))
  })

  it('a plain-text paste at the end of a link does not extend it', () => {
    const ed = setup(doc(p(txt('ab', L('/a')))), sel([0, 0], 2))
    paste(ed, { 'text/plain': 'cd' })
    expect(json(ed)).toEqual(stripIds(doc(p(txt('ab', L('/a')), txt('cd')))))
  })

  it('with several carets, each follows its own place: a link end does not grow, a link middle does', () => {
    const ed = setup(
      doc(p(txt('ab', L('/a')), txt(' '), txt('cdef', L('/c')))),
      createSelection([
        { anchor: { path: [0, 0], offset: 2 }, focus: { path: [0, 0], offset: 2 } },
        { anchor: { path: [0, 2], offset: 2 }, focus: { path: [0, 2], offset: 2 } },
      ]),
    )
    type(ed, 'x')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('ab', L('/a')), txt('x '), txt('cdxef', L('/c'))))))
  })

  it('the typed text after a link is one undo step with the typing', () => {
    const ed = setup(doc(p(txt('ab', L('/a')))), sel([0, 0], 2))
    type(ed, 'c')
    ed.commands.undo()
    expect(json(ed)).toEqual(stripIds(doc(p(txt('ab', L('/a'))))))
  })
})

describe('autolink', () => {
  it('a typed url followed by a space becomes a link; undo removes only the link', () => {
    const ed = setup(doc(p(txt('see '))), sel([0, 0], 4))
    type(ed, 'https://a.com/x ')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('see '), txt('https://a.com/x', L('https://a.com/x')), txt(' ')))))
    ed.commands.undo()
    expect(json(ed)).toEqual(stripIds(doc(p(txt('see https://a.com/x ')))))
  })

  it('trailing punctuation stays out of the link; www. gets https://', () => {
    const ed = setup(doc(p(txt(''))), sel([0, 0], 0))
    type(ed, 'www.a.com. ')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('www.a.com', L('https://www.a.com')), txt('. ')))))
  })

  it('a url inside a word, plain words, and a url in a no-mark block are left alone', () => {
    const ed = setup(doc(p(txt(''))), sel([0, 0], 0))
    type(ed, 'xhttps://a.com hello ')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('xhttps://a.com hello ')))))
    const c = setup(doc(el('code', txt(''))), sel([0, 0], 0))
    type(c, 'https://a.com ')
    expect(json(c)).toEqual(stripIds(doc(el('code', txt('https://a.com ')))))
  })

  const enter = (ed: ReturnType<typeof setup>, inputType = 'insertParagraph') => ed.handleIntent({ inputType, data: null, range: null })

  it('a url before Enter becomes a link in the split; one undo reverts both', () => {
    const ed = setup(doc(p(txt('go https://a.com'))), sel([0, 0], 16))
    expect(ed.runKeymap('Enter')).toBe(false)
    enter(ed)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('go '), txt('https://a.com', L('https://a.com'))), p(txt('')))))
    expect(ed.state.selection).toEqual(sel([1, 0], 0))
    ed.commands.undo()
    expect(json(ed)).toEqual(stripIds(doc(p(txt('go https://a.com')))))
    expect(ed.state.selection).toEqual(sel([0, 0], 16))
  })

  it('Shift-Enter (insertLineBreak) and the splitBlock command autolink too', () => {
    const ed = setup(doc(p(txt('https://a.com'))), sel([0, 0], 13))
    enter(ed, 'insertLineBreak')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('https://a.com', L('https://a.com'))), p(txt('')))))
    const cmd = setup(doc(p(txt('https://b.com'))), sel([0, 0], 13))
    cmd.commands.splitBlock()
    expect(json(cmd)).toEqual(stripIds(doc(p(txt('https://b.com', L('https://b.com'))), p(txt('')))))
  })

  it('Enter in the middle of a block links only a url that ends the first half; a split after plain text links nothing', () => {
    const ed = setup(doc(p(txt('https://a.com rest'))), sel([0, 0], 13))
    enter(ed)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('https://a.com', L('https://a.com'))), p(txt(' rest')))))
    const plain = setup(doc(p(txt('hello'))), sel([0, 0], 5))
    enter(plain)
    expect(json(plain)).toEqual(stripIds(doc(p(txt('hello')), p(txt('')))))
  })

  it('Enter at several carets links the url before each', () => {
    const ed = setup(
      doc(p(txt('a https://a.com')), p(txt('b www.b.com'))),
      createSelection([range(15, 15, [0, 0]), range(11, 11, [1, 0])]),
    )
    enter(ed)
    expect(json(ed)).toEqual(
      stripIds(
        doc(
          p(txt('a '), txt('https://a.com', L('https://a.com'))),
          p(txt('')),
          p(txt('b '), txt('www.b.com', L('https://www.b.com'))),
          p(txt('')),
        ),
      ),
    )
  })

  it.each([
    ['(https://a.com) ', '(', 'https://a.com', ') '],
    ['"https://a.com" ', '"', 'https://a.com', '" '],
    ['*https://a.com* ', '*', 'https://a.com', '* '],
    ['_www.a.com_ ', '_', 'www.a.com', '_ '],
    ['~https://a.com~ ', '~', 'https://a.com', '~ '],
    ['https://a.com/x] ', '', 'https://a.com/x', '] '],
    ['https://a.com/x}. ', '', 'https://a.com/x', '}. '],
    ['https://a.com> ', '', 'https://a.com', '> '],
    ['https://a.com/(x) ', '', 'https://a.com/(x)', ' '],
    ['https://a.com/[x] ', '', 'https://a.com/[x]', ' '],
  ])('typing %j links only the url', (typed, before, url, after) => {
    const ed = setup(doc(p(txt(''))), sel([0, 0], 0))
    type(ed, typed)
    const href = url.startsWith('www.') ? `https://${url}` : url
    const children = [...(before ? [txt(before)] : []), txt(url, L(href)), txt(after)]
    expect(json(ed)).toEqual(stripIds(doc(p(...children))))
  })

  it('a url after another character ([, <, a letter) is not autolinked', () => {
    for (const typed of ['[https://a.com ', '<https://a.com ', 'xhttps://a.com ']) {
      const ed = setup(doc(p(txt(''))), sel([0, 0], 0))
      type(ed, typed)
      expect(json(ed)).toEqual(stripIds(doc(p(txt(typed)))))
    }
  })

  it('a bare email is not autolinked', () => {
    const ed = setup(doc(p(txt(''))), sel([0, 0], 0))
    type(ed, 'me@a.com ')
    expect(json(ed)).toEqual(stripIds(doc(p(txt('me@a.com ')))))
  })
})

describe('paste', () => {
  it('pasting a url over a range links the range and keeps its text', () => {
    const ed = setup(doc(p(txt('abcd'))), sel([0, 0], 1, [0, 0], 3))
    expect(paste(ed, { 'text/plain': 'https://a.com' })).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('a'), txt('bc', L('https://a.com')), txt('d')))))
  })

  it('pasting a bare url at a caret inserts it linked', () => {
    const ed = setup(doc(p(txt('ab'))), sel([0, 0], 1))
    expect(paste(ed, { 'text/plain': ' https://a.com ' })).toBe(true)
    expect(json(ed)).toEqual(stripIds(doc(p(txt('a'), txt('https://a.com', L('https://a.com')), txt('b')))))
  })

  it('a non-url paste, an unsafe url and a url in a no-mark block go to the core default', () => {
    const ed = setup(doc(p(txt('ab'))), sel([0, 0], 1))
    paste(ed, { 'text/plain': 'hello world' })
    paste(ed, { 'text/plain': 'javascript:alert(1)' })
    expect(json(ed)).toEqual(stripIds(doc(p(txt('ahello worldjavascript:alert(1)b')))))
    const c = setup(doc(el('code', txt('ab'))), sel([0, 0], 1))
    paste(c, { 'text/plain': 'https://a.com' })
    expect(json(c)).toEqual(stripIds(doc(el('code', txt('ahttps://a.comb')))))
  })
})

describe('Mod-k', () => {
  it('calls the edit listeners and claims the key only when one is registered', () => {
    const ed = setup(doc(p(txt('ab'))), sel([0, 0], 0, [0, 0], 2))
    expect(ed.runKeymap('Ctrl-k')).toBe(false)
    const listener = vi.fn()
    const off = ed.storage.link.onEditRequest(listener)
    expect(ed.runKeymap('Ctrl-k')).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    expect(ed.runKeymap('Ctrl-k')).toBe(false)
  })
})

describe('click', () => {
  it('a click on a link never navigates; Mod-click opens it in a new tab', () => {
    const ed = setup(doc(p(txt('ab', L('https://a.com')))))
    const root = document.createElement('div')
    document.body.appendChild(root)
    ed.mount(root)
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const a = root.querySelector('a')!
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    a.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    expect(open).not.toHaveBeenCalled()
    const modClick = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    a.dispatchEvent(modClick)
    expect(open).toHaveBeenCalledWith('https://a.com', '_blank', 'noopener,noreferrer')
    // An anchor that is not a rendered link mark (e.g. inside a node view) is left alone.
    const other = document.createElement('a')
    other.href = 'https://b.com'
    root.appendChild(other)
    const plain = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    other.dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
    ed.destroy()
    root.remove()
  })
})
