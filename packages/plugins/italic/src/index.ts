/**
 * Italic mark (`@penline/italic`). Renders `<em>`; `options.HTMLAttributes` is merged into it.
 * No React view, so no `data-*` attributes and no parts.
 */
import {
  definePlugin,
  getNode,
  mainRange,
  mergeAttrs,
  parentPath,
  type Command,
  type ElementNode,
  type HTMLAttributes,
  type Point,
  type Range,
  type Transaction,
} from '@penline/core'
import { mapSince, marksAt } from '@penline/core/internal'

export interface ItalicOptions {
  /** Extra attributes merged into the `<em>`. */
  HTMLAttributes: HTMLAttributes
}

const NAME = 'italic'

/** The point `n` characters before `from`, across the sibling texts of its parent; null when they run out or an element is in the way. */
function charsBefore(tr: Transaction, from: Point, n: number): Point | null {
  const parent = parentPath(from.path)
  const siblings = (getNode(tr.doc, parent) as ElementNode).children ?? []
  let idx = from.path[from.path.length - 1]!
  let offset = from.offset
  let left = n
  for (;;) {
    const node = siblings[idx]
    if (!node || !('text' in node)) return null
    if (left <= offset) return { path: [...parent, idx], offset: offset - left }
    left -= offset
    if (--idx < 0) return null
    const prev = siblings[idx]
    if (!prev || !('text' in prev)) return null
    offset = prev.text.length
  }
}

/**
 * Input rule handler for `<marker>text<marker>` typed up to the caret (`range` is the whole typed
 * text, `matched` its length): drops both markers and marks the text between them. The stored marks
 * at the caret lose the mark, so typing goes on plain. False (the caller drops the tr) when the
 * markers are not in sibling texts or the mark is not allowed there.
 */
function markRule(tr: Transaction, range: Range, matched: number, markerLength: number): boolean {
  const caret = range.end
  const closeStart = charsBefore(tr, caret, markerLength)
  const openStart = charsBefore(tr, caret, matched)
  const openEnd = charsBefore(tr, caret, matched - markerLength)
  if (!closeStart || !openStart || !openEnd) return false
  // The opening marker goes first, then the text is marked, and the closing marker goes last: that
  // deletion touches the caret, which it leaves at the marker's start, right after the marked text.
  const from = tr.ops.length
  if (!tr.deleteRange({ start: openStart, end: openEnd })) return false
  const inner = mapSince(tr, { anchor: openEnd, focus: closeStart }, from)
  if (!inner || !tr.addMark({ type: NAME, data: {} }, inner) || tr.rejected !== null) return false
  const close = mapSince(tr, { anchor: closeStart, focus: caret }, from)
  if (!close || !tr.deleteRange(close) || !tr.selection) return false
  const marks = marksAt({ doc: tr.doc, selection: tr.selection, storedMarks: tr.storedMarks })
  tr.setStoredMarks(marks.filter((m) => m.type !== NAME))
  return mainRange(tr.selection) !== null
}

export const italic = definePlugin({
  name: NAME,
  options: { HTMLAttributes: {} } as ItalicOptions,
  mark: { render: (_, { options }) => ({ tag: 'em', attrs: mergeAttrs(options.HTMLAttributes, {}) }) },
  parseHTML: [
    { tag: 'em', getData: (el) => (el.style.fontStyle === 'normal' ? false : {}) },
    { tag: 'i', getData: (el) => (el.style.fontStyle === 'normal' ? false : {}) },
    { style: 'font-style', getData: (_, v) => (/^(italic|oblique)\b/.test(v ?? '') ? {} : false) },
  ],
  // Without a selection a mark edit has no target: the command reports that it did nothing.
  commands: () => ({
    toggleItalic: (): Command => ({ tr }) => tr.selection !== null && tr.toggleMark(NAME).rejected === null,
    setItalic: (): Command => ({ tr }) => tr.selection !== null && tr.addMark({ type: NAME, data: {} }).rejected === null,
    unsetItalic: (): Command => ({ tr }) => tr.selection !== null && tr.removeMark(NAME).rejected === null,
  }),
  keymap: (ctx) => ({ 'Mod-i': () => ctx.commands.toggleItalic() }),
  onBeforeInput: (intent, ctx) => (intent.inputType === 'formatItalic' ? ctx.commands.toggleItalic() : false),
  // The opening marker follows neither the marker nor a word character (`2*3*` and `snake_case_`
  // stay as typed); the text starts and ends with a non-space. A `*` after a `*` never opens one,
  // so `**bold**` is left alone, and `* ` (the list rule) cannot match: the text cannot start with a space.
  inputRules: [
    { match: /(?<![*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, handler: (_ctx, m, range, tr) => markRule(tr, range, m[0].length, 1) },
    { match: /(?<![_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, handler: (_ctx, m, range, tr) => markRule(tr, range, m[0].length, 1) },
  ],
})
