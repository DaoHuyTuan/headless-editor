/**
 * Link mark (`@penline/link`); React popover in `@penline/link/react`. The plugin name is `link`.
 *
 * Renders `<a href title? target? rel>`: `options.HTMLAttributes` is merged first, so `href`, `title`,
 * `target` and `rel` (from `options.rel`) always win. Only safe hrefs are stored (`safeHref`): the
 * policy is part of the data schema, so loads, pastes and `setMark` can never store `javascript:`.
 *
 * The core has no notion of inclusive marks: this plugin keeps a link from growing when typing at
 * either of its ends (see `onBeforeInput`).
 */
import { z } from 'zod'
import {
  comparePath,
  comparePoint,
  definePlugin,
  getNode,
  isElement,
  isNodeSelection,
  isText,
  mainRange,
  mergeAttrs,
  parentPath,
  pointEquals,
  textEntries,
  toRange,
  transformPoint,
  type Command,
  type Data,
  type DeepReadonly,
  type Doc,
  type EditorState,
  type HTMLAttributes,
  type InputIntent,
  type Mark,
  type Path,
  type Point,
  type Range,
  type SelectionRange,
  type TextNode,
  type Transaction,
} from '@penline/core'
import { deepEqualJson, FRAGMENT_MIME, marksAt } from '@penline/core/internal'

const NAME = 'link'

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i
const SAFE_SCHEMES = new Set(['http', 'https', 'mailto', 'tel'])

/** The URL as browsers read its scheme: leading/trailing C0 controls and spaces stripped, tabs and newlines removed. */
function normalizeUrl(url: string): string {
  // eslint-disable-next-line no-control-regex
  return url.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '').replace(/[\t\n\r]/g, '')
}

/**
 * `href` when it is safe to put in an `<a href>`, else null. Allowed: `http:`, `https:`, `mailto:`,
 * `tel:` and relative URLs (no scheme); everything else (`javascript:`, `data:`, `vbscript:`,
 * `file:`, …) is null. The scheme is read the way browsers do (the image plugin's `safeSrc` rule):
 * after stripping leading/trailing C0 controls and spaces and removing tabs and newlines anywhere.
 */
// TODO(core): switch to the shared core `safeUrl` once it lands (planned core branch).
export function safeHref(href: string): string | null {
  if (typeof href !== 'string') return null
  const url = normalizeUrl(href)
  if (url === '') return null
  const scheme = SCHEME_RE.exec(url)?.[1]?.toLowerCase()
  if (scheme === undefined || SAFE_SCHEMES.has(scheme)) return href
  return null
}

export const LINK_TARGETS = ['_blank', '_self', '_parent', '_top'] as const
export type LinkTarget = (typeof LINK_TARGETS)[number]

/** The `data` of a link mark. */
export interface LinkData {
  href: string
  title?: string
  target?: LinkTarget
}

export interface LinkOptions {
  /** Extra attributes merged into the `<a>` (first: the data-driven ones win). */
  HTMLAttributes: HTMLAttributes
  /** The `rel` of every link. */
  rel: string
  /** Whether a URL typed and followed by a space or Enter becomes a link. */
  autolink: boolean
  /** Whether pasting a URL links the selection (or inserts the URL linked). */
  linkOnPaste: boolean
}

export interface LinkStorage {
  /**
   * Registers a listener for edit requests (`Mod-k`, `requestEdit`): the React `LinkPopover`, or an
   * app's own link UI. Returns the unsubscribe function.
   */
  onEditRequest(listener: () => void): () => void
  /** Calls the edit listeners; false (and `Mod-k` is left to the browser) when there is none. */
  requestEdit(): boolean
}

/** The link around a place: its data and its whole extent (contiguous texts with the same link). */
export interface LinkAt {
  data: LinkData
  range: Range
}

const linkOf = (node: DeepReadonly<TextNode>, name = NAME): Mark | undefined =>
  node.marks.find((m) => m.type === name) as Mark | undefined
const sameLink = (a: Mark | undefined, b: Mark | undefined): boolean => !!a && !!b && deepEqualJson(a.data, b.data)

/** `{ href, title?, target? }` as stored data (no `undefined` keys), or null for an unsafe href. */
function linkData(attrs: LinkData): Data | null {
  if (!attrs || safeHref(attrs.href) === null) return null
  const data: Data = { href: attrs.href }
  if (typeof attrs.title === 'string') data.title = attrs.title
  if (typeof attrs.target === 'string') data.target = attrs.target
  return data
}

/** The text siblings around `point`: the one holding the character before it and the one after it. */
function sides(doc: DeepReadonly<Doc>, point: Point): { before: [DeepReadonly<TextNode>, Path] | null; after: [DeepReadonly<TextNode>, Path] | null } {
  const node = getNode(doc, point.path)
  if (!isText(node)) return { before: null, after: null }
  const parent = parentPath(point.path)
  const el = getNode(doc, parent)
  const children = el && isElement(el) ? (el.children ?? []) : []
  const index = point.path[point.path.length - 1]!
  const sibling = (i: number): [DeepReadonly<TextNode>, Path] | null => {
    const n = children[i]
    return n && isText(n) && n.text.length > 0 ? [n, [...parent, i]] : null
  }
  return {
    before: point.offset > 0 ? [node, point.path] : index > 0 ? sibling(index - 1) : null,
    after: point.offset < node.text.length ? [node, point.path] : sibling(index + 1),
  }
}

/** The extent of the link `mark` the text at `path` carries: its contiguous text siblings with the same link. */
function extentAt(doc: DeepReadonly<Doc>, path: Path, mark: Mark): Range {
  const parent = parentPath(path)
  const el = getNode(doc, parent)
  const children = el && isElement(el) ? (el.children ?? []) : []
  const has = (i: number) => {
    const n = children[i]
    return !!n && isText(n) && sameLink(linkOf(n, mark.type), mark)
  }
  let first = path[path.length - 1]!
  let last = first
  while (has(first - 1)) first--
  while (has(last + 1)) last++
  const end = children[last] as DeepReadonly<TextNode>
  return { start: { path: [...parent, first], offset: 0 }, end: { path: [...parent, last], offset: end.text.length } }
}

/**
 * The link at a caret: the one of the character before it; with no character before it (the start
 * of a block, or after an inline node), the one after it. A caret right before a link that follows
 * text is not in it.
 */
function linkAround(doc: DeepReadonly<Doc>, point: Point, name = NAME): { mark: Mark; range: Range } | null {
  const { before, after } = sides(doc, point)
  const side = before ?? after
  const mark = side && linkOf(side[0], name)
  return side && mark ? { mark, range: extentAt(doc, side[1], mark) } : null
}

/** The covered texts of `range` (non-empty spans only). */
function covered(doc: DeepReadonly<Doc>, range: Range): [DeepReadonly<TextNode>, Path][] {
  const out: [DeepReadonly<TextNode>, Path][] = []
  for (const [node, path] of textEntries(doc, range)) {
    const from = comparePoint({ path, offset: 0 }, range.start) < 0 ? range.start.offset : 0
    const to = comparePoint({ path, offset: node.text.length }, range.end) > 0 ? range.end.offset : node.text.length
    if (to > from) out.push([node as DeepReadonly<TextNode>, path])
  }
  return out
}

/**
 * The link around the main range (on purpose: one place for a popover or a toolbar): for a caret,
 * the link of the character before it (after it at a block start: see `linkAround`); for a range, the link covering all of its
 * text. Null when there is none, or for a node selection.
 */
export function linkAt(state: Pick<EditorState, 'doc' | 'selection'>): LinkAt | null {
  const sel = state.selection
  if (!sel || isNodeSelection(sel)) return null
  const r = toRange(mainRange(sel))
  if (comparePoint(r.start, r.end) === 0) {
    const found = linkAround(state.doc, r.start)
    return found && { data: found.mark.data as unknown as LinkData, range: found.range }
  }
  const texts = covered(state.doc, r)
  const mark = texts[0] && linkOf(texts[0][0])
  if (!mark || !texts.every(([n]) => sameLink(linkOf(n), mark))) return null
  return { data: mark.data as unknown as LinkData, range: extentAt(state.doc, texts[0]![1], mark) }
}

/** Whether the textblock holding the text at `path` allows the link mark. */
function allowsLink(tr: Transaction, path: Path, name: string): boolean {
  const parent = getNode(tr.doc, parentPath(path))
  return !!parent && isElement(parent) && tr.registry.allowsMark(parent.type, name)
}

/** Inserts `text` with the link `data` at every selection range (each range's other marks kept). */
function insertLinked(tr: Transaction, name: string, data: Data, text: string): boolean {
  const sel = tr.selection
  if (!sel || text === '' || !sel.ranges.every((r) => allowsLink(tr, toRange(r).start.path, name))) return false
  const base = marksAt({ doc: tr.doc, selection: sel, storedMarks: tr.storedMarks }).filter((m) => m.type !== name)
  const marks = [...base, { type: name, data }].sort((a, b) => tr.registry.markRank(a.type) - tr.registry.markRank(b.type))
  tr.setStoredMarks(marks)
  tr.insertText(text)
  return tr.rejected === null
}

/** Applies `edit` at every selection range (explicit ranges, one final selection); true when one had a target. */
function eachRange(tr: Transaction, edit: (range: SelectionRange, t: Transaction) => boolean): boolean {
  if (!tr.selection || isNodeSelection(tr.selection)) return false
  let did = false
  tr.forEachRange((range, t) => {
    if (edit(range, t)) did = true
  })
  return did && tr.rejected === null
}

/** `setLink`'s per-range step (see the command). */
function setLink(tr: Transaction, name: string, attrs: LinkData): boolean {
  const data = linkData(attrs)
  if (!data) return false
  const mark = { type: name, data }
  return eachRange(tr, (range, t) => {
    const r = toRange(range)
    if (comparePoint(r.start, r.end) !== 0) {
      if (covered(t.doc, r).length === 0) return false
      t.addMark(mark, range)
      return true
    }
    const found = linkAround(t.doc, r.start, name)
    if (!found) return false
    t.addMark(mark, found.range)
    return true
  })
}

/** `unsetLink`'s per-range step (see the command). */
function unsetLink(tr: Transaction, name: string): boolean {
  return eachRange(tr, (range, t) => {
    const r = toRange(range)
    if (comparePoint(r.start, r.end) !== 0) {
      if (!covered(t.doc, r).some(([n]) => linkOf(n, name))) return false
      t.removeMark(name, range)
      return true
    }
    const found = linkAround(t.doc, r.start, name)
    if (!found) return false
    t.removeMark(name, found.range)
    return true
  })
}

// ---------------------------------------------------------------------------------------------
// Autolink
// ---------------------------------------------------------------------------------------------

/**
 * A URL ending the text: at the run start or after whitespace, `(`, a quote or a GFM emphasis
 * delimiter (`*`, `_`, `~`). Bare emails (no `mailto:`) are not autolinked.
 */
const URL_AT_END = /(?<![^\s("'*_~])((?:https?:\/\/[^\s/?#]+|www\.[^\s/?#]+\.[^\s/?#]+|mailto:[^\s@]+@[^\s@]+)\S*)$/i
/** What the input rule fires on: such a URL followed by the whitespace just typed. */
const URL_TYPED = /(?<![^\s("'*_~])(?:https?:\/\/|www\.|mailto:)\S+\s$/i
/** A whole pasted text that is a URL. */
const URL_ONLY = /^(?:(?:https?:\/\/|www\.)[^\s/?#]+\S*|mailto:[^\s@]+@\S+|tel:[+\d][\d\s().-]*)$/i
/** Punctuation a typed URL ends with that is not part of it (GFM: `?!.,:*_~`, plus `;` and quotes). */
const TRAILING = /[.,;:!?'"*_~]$/
/** Closing brackets left out of a URL's end when unbalanced in it. */
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' }

const count = (s: string, c: string) => s.split(c).length - 1

/** `url` without the trailing punctuation and unbalanced closing brackets that end it. */
function trimUrl(url: string): string {
  for (;;) {
    const last = url[url.length - 1] ?? ''
    const opener = CLOSERS[last]
    if (TRAILING.test(url) || (opener !== undefined && count(url, opener) < count(url, last))) url = url.slice(0, -1)
    else return url
  }
}

const hrefOf = (url: string) => (/^www\./i.test(url) ? `https://${url}` : url)

/** The texts before `point` in its parent that no non-text node separates, with their paths. */
function runBefore(doc: DeepReadonly<Doc>, point: Point): { texts: [string, Path][]; text: string } {
  const parent = parentPath(point.path)
  const texts: [string, Path][] = []
  for (let i = point.path[point.path.length - 1]!; i >= 0; i--) {
    const n = getNode(doc, [...parent, i])
    if (!n || !isText(n)) break
    texts.unshift([i === point.path[point.path.length - 1] ? n.text.slice(0, point.offset) : n.text, [...parent, i]])
  }
  return { texts, text: texts.map(([t]) => t).join('') }
}

function pointIn(texts: [string, Path][], offset: number): Point {
  let acc = 0
  for (const [t, path] of texts) {
    if (offset <= acc + t.length) return { path, offset: offset - acc }
    acc += t.length
  }
  const [t, path] = texts[texts.length - 1]!
  return { path, offset: t.length }
}

/** Links the URL ending at `point` (trailing punctuation left out); false when there is none to link. */
function autolinkAt(tr: Transaction, point: Point, name: string): boolean {
  const node = getNode(tr.doc, point.path)
  if (!isText(node) || !allowsLink(tr, point.path, name)) return false
  const { texts, text } = runBefore(tr.doc, point)
  const m = URL_AT_END.exec(text)
  if (!m) return false
  const url = trimUrl(m[1]!)
  const href = hrefOf(url)
  if (!URL_AT_END.test(url) || safeHref(href) === null) return false
  const range = { start: pointIn(texts, m.index), end: pointIn(texts, m.index + url.length) }
  // Already a link (or partly one): left as it is.
  if (covered(tr.doc, range).some(([n]) => linkOf(n, name))) return false
  tr.addMark({ type: name, data: { href } }, range)
  return tr.rejected === null
}

/** Whether `point` is at the end of the last text of its textblock. */
function atBlockEnd(doc: DeepReadonly<Doc>, point: Point): boolean {
  const node = getNode(doc, point.path)
  if (!isText(node) || point.offset !== node.text.length) return false
  const parent = getNode(doc, parentPath(point.path))
  const children = parent && isElement(parent) ? (parent.children ?? []) : []
  return point.path[point.path.length - 1] === children.length - 1
}

/**
 * After a block split (Enter, Shift-Enter, a list or code-block Enter: any input or command tr that
 * moved a caret to the start of another textblock while the text before it now ends its block),
 * links the URL that ends the block before each such caret. It is appended to the split, so one
 * undo reverts both (unlike the space path, an input rule, whose first undo reverts only the link).
 */
function autolinkAfterSplit(
  trs: readonly Transaction[],
  oldState: EditorState,
  ctx: { editor: { createTransaction(): Transaction }; name: string; options: LinkOptions },
): Transaction | null {
  const sel = oldState.selection
  if (!ctx.options.autolink || !sel || isNodeSelection(sel)) return null
  if (!trs.some((t) => t.docChanged && (t.meta.origin === 'input' || t.meta.origin === 'command') && !t.meta.inputRule)) return null
  const ops = trs.flatMap((t) => (t.meta.origin === 'history' ? [] : t.ops))
  const ends: Point[] = []
  for (const range of sel.ranges) {
    if (!pointEquals(range.anchor, range.focus)) continue
    let before: Point | null = range.focus
    let after: Point | null = range.focus
    for (const op of ops) {
      before = before && transformPoint(before, op, 'backward')
      after = after && transformPoint(after, op, 'forward')
    }
    if (!before || !after || after.offset !== 0 || comparePath(parentPath(before.path), parentPath(after.path)) === 0) continue
    ends.push(before)
  }
  if (ends.length === 0) return null
  const tr = ctx.editor.createTransaction()
  // Last first: linking one URL splits texts, which would shift the paths of later ones in that block.
  ends.sort((a, b) => comparePoint(b, a))
  let did = false
  for (const end of ends) if (atBlockEnd(tr.doc, end) && autolinkAt(tr, end, ctx.name)) did = true
  return did && tr.docChanged ? tr : null
}

// ---------------------------------------------------------------------------------------------
// Typing at a link's ends
// ---------------------------------------------------------------------------------------------

/**
 * Before typed text is inserted: when the marks typing would use carry a link and some caret is at
 * an end of that link (the character before or after it is not in the link), the stored marks drop
 * it (a stored-marks-only tr, no ops), so the link does not grow. The stored marks are one set for
 * the whole selection, so with several carets one at an end drops the link for all.
 */
// TODO(core): replace with `inclusive: false` on the mark spec once core `MarkSpec.inclusive` lands (planned core branch).
function keepLinkFromGrowing(intent: InputIntent, ctx: { editor: { state: EditorState; createTransaction(): Transaction; dispatch(tr: Transaction): void }; name: string }): void {
  const state = ctx.editor.state
  const sel = state.selection
  if (!sel || isNodeSelection(sel) || state.storedMarks) return
  if (sel.ranges.some((r) => comparePoint(toRange(r).start, toRange(r).end) !== 0)) return
  const marks = marksAt(state)
  const link = marks.find((m) => m.type === ctx.name)
  if (!link) return
  const carets = intent.range && sel.ranges.length === 1 ? [toRange(intent.range).start] : sel.ranges.map((r) => r.focus)
  const atEnd = carets.some((point) => {
    const { before, after } = sides(state.doc, point)
    return !before || !after || !sameLink(linkOf(before[0], ctx.name), link) || !sameLink(linkOf(after[0], ctx.name), link)
  })
  if (!atEnd) return
  const tr = ctx.editor.createTransaction()
  tr.meta.origin = 'input'
  tr.setStoredMarks(marks.filter((m) => m.type !== ctx.name))
  ctx.editor.dispatch(tr)
}

/** A paste of one URL: links the selected ranges, or inserts the URL linked at carets. */
function pasteUrl(intent: InputIntent, ctx: { editor: { state: EditorState; createTransaction(): Transaction; dispatch(tr: Transaction): void }; name: string; options: LinkOptions }): boolean {
  const dt = intent.dataTransfer
  if (!ctx.options.linkOnPaste || !dt || (dt.files && dt.files.length > 0) || dt.getData(FRAGMENT_MIME)) return false
  const text = dt.getData('text/plain').trim()
  if (!URL_ONLY.test(text)) return false
  const href = hrefOf(text)
  if (safeHref(href) === null) return false
  const sel = ctx.editor.state.selection
  if (!sel || isNodeSelection(sel)) return false
  const tr = ctx.editor.createTransaction()
  tr.meta.origin = 'paste'
  const data: Data = { href }
  const ranges = sel.ranges.map(toRange)
  if (!ranges.every((r) => allowsLink(tr, r.start.path, ctx.name))) return false
  const ok = ranges.every((r) => covered(tr.doc, r).length > 0)
    ? eachRange(tr, (range, t) => {
        t.addMark({ type: ctx.name, data }, range)
        return true
      })
    : insertLinked(tr, ctx.name, data, text)
  if (!ok || tr.rejected !== null) return false
  ctx.editor.dispatch(tr)
  return true
}

/** The attribute every rendered link mark carries (`data-penline-link`): the click handler only acts on these. */
export const LINK_ATTR = 'data-penline-link'

/** `rel` with `noopener` added when the effective target is `_blank` and it lacks it. */
function relFor(rel: string, target: string | number | undefined): string | undefined {
  const tokens = (rel ?? '').split(/\s+/).filter(Boolean)
  if (target === '_blank' && !tokens.includes('noopener')) tokens.push('noopener')
  return tokens.length > 0 ? tokens.join(' ') : undefined
}

export const link = definePlugin({
  name: NAME,
  mark: {
    // `title` / `target` are set only when the data has them, so an `HTMLAttributes` default (e.g.
    // `target: '_blank'`) applies to links without one. A `_blank` target always gets `noopener`.
    render: (data, { options }) => {
      const attrs: HTMLAttributes = {
        href: typeof data.href === 'string' ? (safeHref(data.href) ?? undefined) : undefined,
        [LINK_ATTR]: '',
      }
      if (typeof data.title === 'string') attrs.title = data.title
      if (typeof data.target === 'string') attrs.target = data.target
      const target = attrs.target ?? options.HTMLAttributes.target
      attrs.rel = relFor(options.rel, target)
      return { tag: 'a', attrs: mergeAttrs(options.HTMLAttributes, attrs) }
    },
  },
  data: z.object({
    href: z.string().refine((href) => safeHref(href) !== null, 'Unsafe link href'),
    title: z.string().optional(),
    target: z.enum(LINK_TARGETS).optional(),
  }),
  options: { HTMLAttributes: {}, rel: 'noopener noreferrer nofollow', autolink: true, linkOnPaste: true } as LinkOptions,
  commands: (ctx) => ({
    /**
     * At every range: a range with text gets the link; a caret in a link gets that link's whole
     * extent updated; a caret elsewhere is left alone. False for an unsafe href, or when no range
     * had a target.
     */
    setLink:
      (attrs: LinkData): Command =>
      ({ tr }) =>
        setLink(tr, ctx.name, attrs),
    /** At every range: a caret in a link removes that whole link; a range removes the link there. */
    unsetLink:
      (): Command =>
      ({ tr }) =>
        unsetLink(tr, ctx.name),
    /** `unsetLink` when every range is in a link, else `setLink(attrs)`. */
    toggleLink:
      (attrs: LinkData): Command =>
      ({ tr }) => {
        const sel = tr.selection
        const inLink =
          !!sel &&
          sel.ranges.every((range) => {
            const r = toRange(range)
            if (comparePoint(r.start, r.end) === 0) return !!linkAround(tr.doc, r.start, ctx.name)
            const texts = covered(tr.doc, r)
            return texts.length > 0 && texts.every(([n]) => linkOf(n, ctx.name))
          })
        return inLink ? unsetLink(tr, ctx.name) : setLink(tr, ctx.name, attrs)
      },
    /** Inserts `text` (default: the href) linked at every range. False for an unsafe href or a block without links. */
    insertLink:
      (attrs: LinkData, text: string = attrs.href): Command =>
      ({ tr }) => {
        const data = linkData(attrs)
        return !!data && insertLinked(tr, ctx.name, data, text)
      },
  }),
  storage: (): LinkStorage => {
    const listeners = new Set<() => void>()
    return {
      onEditRequest: (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      requestEdit: () => {
        if (listeners.size === 0) return false
        for (const listener of [...listeners]) listener()
        return true
      },
    }
  },
  keymap: (ctx) => ({
    'Mod-k': () => ctx.storage.requestEdit(),
  }),
  inputRules: [
    {
      match: URL_TYPED,
      handler: (ctx, _match, range, tr) =>
        ctx.options.autolink && range.end.offset > 0 && autolinkAt(tr, { path: range.end.path, offset: range.end.offset - 1 }, ctx.name),
    },
  ],
  parseHTML: [
    {
      tag: 'a',
      getData: (el) => {
        const href = el.getAttribute('href')
        if (href === null || safeHref(href) === null) return false
        const data: Data = { href }
        const title = el.getAttribute('title')
        if (title) data.title = title
        const target = el.getAttribute('target')
        if (target && (LINK_TARGETS as readonly string[]).includes(target)) data.target = target
        return data
      },
    },
  ],
  // Enter / Shift-Enter after a URL: linked in the split's own undo step.
  appendTransaction: (trs, oldState, _newState, ctx) => autolinkAfterSplit(trs, oldState, ctx),
  onBeforeInput: (intent, ctx) => {
    if (intent.inputType === 'insertFromPaste') return pasteUrl(intent, ctx)
    if (intent.inputType === 'insertText') keepLinkFromGrowing(intent, ctx)
    return false
  },
  // A click on a link never navigates while editing; Mod-click (Ctrl, or Cmd on a Mac) opens it in a new tab.
  onMount: (_ctx, view) => {
    const root = view.root
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.(`a[href][${LINK_ATTR}]`)
      if (!a || !root.contains(a)) return
      e.preventDefault()
      if (!e.ctrlKey && !e.metaKey) return
      const href = safeHref(a.getAttribute('href') ?? '')
      if (href !== null) root.ownerDocument.defaultView?.open(href, '_blank', 'noopener,noreferrer')
    }
    root.addEventListener('click', onClick)
    return () => root.removeEventListener('click', onClick)
  },
})
