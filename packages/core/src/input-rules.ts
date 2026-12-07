import type { Editor } from './editor'
import { isNodeSelection } from './model/editable'
import { pointEquals } from './model/path'
import { createSelection, mainRange, single } from './model/selection'
import { getNode } from './model/node'
import { parentPath } from './model/path'
import type { Data, ElementNode, Point, Range, SelectionRange } from './model/types'
import { transformRange } from './ops/transform'
import { blockAt } from './schema/predicates'
import type { AnyPlugin, InputRule, PluginContext } from './plugin/types'
import { marksAt } from './transaction/marks'
import { lockSelection, mapSince } from './transaction/ranges'
import { textBeforeCaret } from './suggestion'
import { fromBlockOffset } from './transaction/text'
import { Transaction } from './transaction/transaction'

/** Meta key set on the tr of a fired input rule (recorded as its own history entry of kind `'other'`). */
export const INPUT_RULE_META = 'inputRule'

type RulesEditor = Pick<Editor, 'state' | 'registry' | 'createTransaction' | 'dispatch'>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContextOf = (plugin: AnyPlugin) => PluginContext<any, any, any, any>

const anchoredCache = new WeakMap<RegExp, RegExp>()

/**
 * `match` anchored to the end of the text (`(?:source)(?![\s\S])`, same flags): its leftmost match
 * is the leftmost one ending at the caret, whether or not the rule wrote `$`. The source's groups,
 * `^` and flags keep their meaning.
 */
function anchored(match: RegExp): RegExp {
  let re = anchoredCache.get(match)
  if (!re) anchoredCache.set(match, (re = new RegExp(`(?:${match.source})(?![\\s\\S])`, match.flags)))
  return re
}

/**
 * Tries the rules (every plugin's, by priority) at `caret`: each matching rule gets `trFor()` and the
 * first handler returning true wins. Returns that tr, or null when no rule fired.
 */
function fireAt(editor: RulesEditor, contextOf: ContextOf, probe: Transaction, caret: Point, trFor: () => Transaction): Transaction | null {
  const found = textBeforeCaret(probe, caret)
  if (!found) return null
  const { run, text } = found
  for (const plugin of editor.registry.plugins) {
    for (const rule of plugin.spec.inputRules ?? []) {
      const re = anchored(rule.match)
      re.lastIndex = 0
      const match = re.exec(text)
      if (!match || match.index + match[0].length !== text.length) continue
      const range: Range = { start: fromBlockOffset(run, match.index), end: caret }
      const tr = trFor()
      tr.meta.origin = 'input'
      tr.meta[INPUT_RULE_META] = true
      if (rule.handler(contextOf(plugin), match, range, tr)) return tr
    }
  }
  return null
}

/**
 * Runs the input rules of every plugin, by priority, against the text of each caret's run (the
 * block's texts no inline atom separates, model text only) from its start to the caret: the same
 * text `findTrigger` searches when given the registry (`textBeforeCaret`). A rule's `match` must
 * match text ending at the caret: it is tested anchored there, so a rule without `$` gets the
 * leftmost match ending at the caret (not the leftmost match, which may end earlier). At each
 * collapsed caret, checked on its own, the first handler returning true wins and ends that caret's
 * run. Every firing goes into one rule tr (origin `input`, meta `inputRule: true`), dispatched when
 * it changed anything, so the rules are one undo step after the typing. True when a rule fired.
 *
 * Each matching rule gets a fresh tr; a handler returning false has its tr dropped. With several
 * carets, a handler's tr starts from the rule tr so far (its `range` mapped through the earlier
 * firings) with only its own caret as the selection, so its edits (no-range calls included) act
 * there; when it returns true its doc ops are added to the rule tr, its caret becomes that tr's
 * result and the other ranges are mapped. A handler must not set the selection then:
 * `setSelection` throws in dev mode.
 */
export function runInputRules(editor: RulesEditor, contextOf: ContextOf): boolean {
  const sel = editor.state.selection
  if (!sel || isNodeSelection(sel)) return false
  if (sel.ranges.length === 1) {
    const range = mainRange(sel)
    if (!pointEquals(range.anchor, range.focus)) return false
    const tr = fireAt(editor, contextOf, editor.createTransaction(), range.focus, () => editor.createTransaction())
    if (!tr) return false
    if (tr.ops.length > 0) editor.dispatch(tr)
    return true
  }
  const shared = editor.createTransaction()
  shared.meta.origin = 'input'
  shared.meta[INPUT_RULE_META] = true
  // Every range, kept mapped through the firings; a fired caret becomes its handler's result.
  const ranges: (SelectionRange | null)[] = [...sel.ranges]
  const checked = sel.ranges.map((r) => pointEquals(r.anchor, r.focus))
  let fired = false
  for (let i = 0; i < ranges.length; i++) {
    const own = ranges[i]
    if (!own || !checked[i]) continue
    // The handler sees only its own caret: its edits (no-range calls included) act there, and the
    // other carets are not its to move.
    const handlerTr = (): Transaction => {
      const state = { ...editor.state, doc: shared.doc, selection: single(own), storedMarks: shared.storedMarks }
      const tr = new Transaction(state, editor.registry, { dev: shared.dev })
      lockSelection(tr, 'An input rule handler must not set the selection when there are several ranges')
      return tr
    }
    const tr = fireAt(editor, contextOf, shared, own.focus, handlerTr)
    if (!tr) continue
    fired = true
    for (const op of tr.ops) {
      if (op.type === 'set_selection') continue
      shared.apply(op)
      ranges.forEach((r, j) => {
        // Carets before this one are done: one at the match start stays before the replacement.
        if (r && j !== i) ranges[j] = transformRange(r, op, j < i ? 'backward' : 'forward')
      })
    }
    Object.assign(shared.meta, tr.meta)
    shared.setStoredMarks(tr.storedMarks)
    if (tr.rejected !== null && shared.rejected === null) shared.rejected = tr.rejected
    ranges[i] = tr.selection ? mainRange(tr.selection) : null
  }
  if (!fired) return false
  const out = ranges.filter((r): r is SelectionRange => r !== null)
  if (out.length > 0) {
    // `setSelection` clears the stored marks: they are the handlers' own.
    const marks = shared.storedMarks
    const main = ranges.slice(0, sel.main + 1).filter((r) => r !== null).length - 1
    shared.setSelection(createSelection(out, Math.max(main, 0))).setStoredMarks(marks)
  }
  if (shared.ops.length > 0) editor.dispatch(shared)
  return true
}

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
 * An input rule handler for markdown-style marks: `match` must match `<marker>text<marker>` ending at
 * the caret, with `markerLength` characters per marker (`*` is 1, `~~` is 2). The handler drops both
 * markers and adds the mark `markType` (with `data`) to the text between them, then takes the mark
 * off the stored marks at the caret so typing goes on plain. It reads the length of the typed text
 * from `match[0]`, so the regex must match only the markers and the text between them (a lookbehind
 * for what may precede is fine). It returns false (the rule's tr is dropped, so nothing is deleted)
 * when the markers are not in sibling texts of one parent, or the block does not allow the mark.
 *
 * ```ts
 * { match: /(?<![*\p{L}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u, handler: markInputRule('italic', 1) }
 * ```
 */
export function markInputRule(markType: string, markerLength: number, data: Data = {}): InputRule['handler'] {
  return (_ctx, match, range, tr) => {
    const caret = range.end
    const matched = match[0].length
    // Normalization would strip a mark the block does not allow, after the markers were deleted.
    const block = blockAt(tr.doc, tr.registry, caret.path)
    if (!block || !tr.registry.allowsMark((getNode(tr.doc, block) as ElementNode).type, markType)) return false
    const closeStart = charsBefore(tr, caret, markerLength)
    const openStart = charsBefore(tr, caret, matched)
    const openEnd = charsBefore(tr, caret, matched - markerLength)
    if (!closeStart || !openStart || !openEnd || matched <= 2 * markerLength) return false
    // The opening marker goes first, then the text is marked, and the closing marker goes last: that
    // deletion touches the caret, which it leaves at the marker's start, right after the marked text.
    const from = tr.ops.length
    if (!tr.deleteRange({ start: openStart, end: openEnd })) return false
    const inner = mapSince(tr, { anchor: openEnd, focus: closeStart }, from)
    if (!inner || !tr.addMark({ type: markType, data }, inner) || tr.rejected !== null) return false
    const close = mapSince(tr, { anchor: closeStart, focus: caret }, from)
    if (!close || !tr.deleteRange(close) || !tr.selection) return false
    const marks = marksAt({ doc: tr.doc, selection: tr.selection, storedMarks: tr.storedMarks }, tr.registry)
    tr.setStoredMarks(marks.filter((m) => m.type !== markType))
    return true
  }
}
