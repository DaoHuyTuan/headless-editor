import { sanitizeFragment } from './content/sanitize'
import type { Editor } from './editor'
import { isNodeSelection, nearestEditablePoint } from './model/editable'
import { createId } from './model/id'
import { mainRange, single } from './model/selection'
import { comparePoint, toRange } from './model/path'
import { cloneJson } from './model/node'
import type { Data, Json, Path, Selection, SelectionRange } from './model/types'
import { definePlugin } from './plugin/define'
import type { Command, InputIntent } from './plugin/types'
import { insertFragment, type Fragment } from './transaction/fragment'
import { addMark, removeMark, toggleMark } from './transaction/marks'
import { FRAGMENT_MIME, parseRichSlice, parseSliceFromClipboard, transformPastedSlice } from './content/clipboard'
import { insertSlice, type Slice } from './transaction/slice'
import type { Transaction } from './transaction/transaction'
import { deleteBackward, deleteForward, deleteRange, insertText, selectAll, splitBlock, type DeleteUnit } from './transaction/text'

/**
 * The text an insert intent carries: `data`, else the plain text in `dataTransfer` (Chromium sends
 * spellcheck/autocorrect `insertReplacementText` with `data === null`). Null when there is none;
 * `getData` returns '' when the type is missing, so that counts as none too.
 */
function intentText(intent: InputIntent): string | null {
  return intent.data ?? (intent.dataTransfer?.getData('text/plain') || null)
}

/**
 * Whether the intent addresses the main range (plain typing / pasting at the selection): no range,
 * or the main range's span (in either direction: a target range is always forward).
 */
function targetsMain(intent: InputIntent, sel: Selection): boolean {
  if (!intent.range) return true
  const a = toRange(intent.range)
  const b = toRange(mainRange(sel))
  return comparePoint(a.start, b.start) === 0 && comparePoint(a.end, b.end) === 0
}

/** Inserts the intent's text into `intent.range` (or the selection). Without text, does nothing (false). */
function insertIntentText(tr: Transaction, intent: InputIntent): boolean {
  const text = intentText(intent)
  if (text === null) return false
  // With a node selection the model selection is authoritative (the DOM range is only its caret):
  // typing replaces the selected node.
  if (isNodeSelection(tr.selection)) return insertText(tr, text)
  const sel = tr.selection
  // With one range the intent's range is used as it always was.
  if (!sel || sel.ranges.length === 1) return insertText(tr, text, intent.range ?? undefined)
  // Several ranges: plain typing (the intent targets the main range) goes to every range.
  const range = intent.range
  // Replacement text (spellcheck, autocorrect) always addresses its own range, even the main one.
  const targeted = intent.inputType === 'insertReplacementText'
  if (!range || (!targeted && targetsMain(intent, sel))) return insertText(tr, text)
  // An intent with its own target (autocorrect, spellcheck) applies only there (spec §8 call 13).
  collapseTo(tr, range)
  return insertText(tr, text, range)
}

/**
 * Collapses the selection to `range` alone, keeping the stored marks: an input that addresses one
 * place (an intent's own target, a drop point) drops the other ranges (spec §5.4).
 */
function collapseTo(tr: Transaction, range: SelectionRange): void {
  const marks = tr.storedMarks
  tr.setSelection(single(range)).setStoredMarks(marks)
}

/**
 * A deletion intent whose target is away from the main range (spellcheck or autocorrect deleting
 * elsewhere): the selection collapses to that target and exactly it is deleted. Returns null when the
 * core's own unit logic applies instead: no target, a collapsed one, one touching or containing the main
 * range (on desktop the target is the character next to the caret; the core then deletes by its own
 * units at every range), or a node selection (the model selection is authoritative).
 */
function deleteRemoteTarget(tr: Transaction, intent: InputIntent): boolean | null {
  const sel = tr.selection
  const range = intent.range
  if (!sel || !range || isNodeSelection(sel)) return null
  const target = toRange(range)
  if (comparePoint(target.start, target.end) === 0) return null
  const main = toRange(mainRange(sel))
  const touches = comparePoint(target.start, main.end) <= 0 && comparePoint(target.end, main.start) >= 0
  if (touches) return null
  collapseTo(tr, range)
  return deleteRange(tr)
}

/** Transfer input types the core inserts itself, and the origin of their tr. */
const PASTE_INPUT: Record<string, 'paste' | 'input'> = { insertFromPaste: 'paste', insertFromDrop: 'input' }

/**
 * Where a paste / drop goes: null for the selection, else a range (passed to `transformPasted` too).
 * - A drop: its drop point (`intent.range`), also while a node is selected.
 * - A paste over a node selection: null, the fragment replaces the node in place, as typing does.
 * - A paste with several ranges: null (the same fragment at every range, spec §5.4) when the intent
 *   targets the main range or nothing; a paste at another range goes only there (and collapses,
 *   as any intent with its own target: spec §8 call 13). With one range
 *   `intent.range` is kept as it always was (it is the selection).
 */
function transferTarget(intent: InputIntent, sel: Selection | null): SelectionRange | null {
  if (!sel) return intent.range
  // A drop goes to its drop point, even while a node is selected (it never replaces that node).
  if (intent.inputType === 'insertFromDrop' && intent.range) return intent.range
  if (isNodeSelection(sel)) return null
  if (intent.inputType !== 'insertFromPaste' || sel.ranges.length === 1) return intent.range
  return targetsMain(intent, sel) ? null : intent.range
}

/**
 * Default paste / drop: parses the `dataTransfer` flavors (json, html, text) and inserts the
 * fragment (see `transferTarget`): a paste at every selection range, a drop only at its drop point,
 * the selection collapsing to that one range. A transfer without usable content is still consumed,
 * so the browser never inserts anything itself. Content that fits nowhere at the target is never
 * inserted in part: a rich slice falls back to the plain-text flavor (one target), and when nothing
 * can be inserted the result is false (no ops), so the caller of `handleIntent` can tell. The
 * fallback parses the text flavor anew, so `transformPasted` runs a second time (on plain text).
 */
function insertTransfer(intent: InputIntent, editor: Editor): boolean {
  const transfer = intent.dataTransfer
  if (!transfer) return false
  const sel = editor.state.selection
  const at = transferTarget(intent, sel)
  const data = {
    json: transfer.getData(FRAGMENT_MIME),
    html: transfer.getData('text/html'),
    text: transfer.getData('text/plain'),
  }
  // A paste at several ranges parses once per range, each with `info.at` set to that range: a
  // `transformPasted` that decides by position (the code block: plain text inside a code block, rich
  // elsewhere) then sees every caret's own context. With one range the selection is the target
  // (`info.at` as it always was).
  if (sel && !isNodeSelection(sel) && !at && sel.ranges.length > 1 && intent.inputType === 'insertFromPaste') {
    // The json / html flavor is parsed once (it does not depend on the range); each range then gets its
    // own copy through `transformPasted`. Plain text is read per range: its marks are the range's.
    const rich = parseRichSlice(editor, data)
    const slices = sel.ranges.map((range) =>
      rich.slice.content.length > 0
        ? transformPastedSlice(
            editor,
            { ...rich, slice: { ...rich.slice, content: cloneJson(rich.slice.content as unknown as Json) as unknown as Fragment } },
            range,
          )
        : parseSliceFromClipboard(editor, data, { at: range }),
    )
    if (slices.every((s) => s.content.length === 0)) return true
    const tr = editor.createTransaction()
    tr.meta.origin = PASTE_INPUT[intent.inputType]!
    tr.meta.inputType = intent.inputType
    let failed = false
    tr.forEachRange((range, t, i) => {
      const slice = slices[i]!
      if (slice.content.length > 0 && !insertSlice(t, slice, range)) failed = true
    })
    if (failed) return false
    if (tr.ops.length > 0) editor.dispatch(tr)
    return true
  }
  const slice = parseSliceFromClipboard(editor, data, { at })
  if (slice.content.length === 0) return true
  const insert = (content: Slice): boolean => {
    const tr = editor.createTransaction()
    tr.meta.origin = PASTE_INPUT[intent.inputType]!
    tr.meta.inputType = intent.inputType
    // A drop, or a paste with its own target, goes to one place: the selection collapses there (a
    // drop with no point: to the main range). A paste at the selection goes to every range.
    if (sel && (sel.ranges.length > 1 || isNodeSelection(sel)) && (at || intent.inputType === 'insertFromDrop'))
      collapseTo(tr, at ?? mainRange(sel))
    if (!sel && !at) caretAtDocEnd(tr)
    if (!insertSlice(tr, content, at ?? undefined)) return false
    if (tr.ops.length > 0) editor.dispatch(tr)
    return true
  }
  if (insert(slice)) return true
  // Rich content that fits nowhere at the target (blocks pasted into an isolating node that holds
  // one paragraph) falls back to the plain-text flavor; when that fits nowhere either (or there is
  // none), nothing is inserted and the intent reports it as not handled.
  if (!data.text || (!data.json && !data.html)) return false
  const plain = parseSliceFromClipboard(editor, { text: data.text }, { at })
  return plain.content.length > 0 && insert(plain)
}

/**
 * Puts a caret at the end of the doc's last editable text, for a paste with no model selection
 * (nothing to paste into otherwise, and the browser's paste is already prevented); with no editable
 * text at all, into a new empty default block appended at the end.
 */
function caretAtDocEnd(tr: Transaction): void {
  const count = tr.doc.children.length
  let point = nearestEditablePoint(tr.doc, tr.registry, [count])
  if (!point) {
    tr.insertNode([count], { id: createId(), type: tr.registry.defaultBlock, data: {}, children: [{ text: '', marks: [] }] })
    point = { path: [count, 0], offset: 0 }
  }
  tr.setSelection(single({ anchor: point, focus: point }))
}

/** Default `beforeinput` handling: inputType → edit on the tr. Returning false leaves the intent unhandled. */
const INPUT_ACTIONS: Record<string, (tr: Transaction, intent: InputIntent) => boolean> = {
  insertText: insertIntentText,
  insertReplacementText: insertIntentText,
  deleteContentBackward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteBackward(tr, 'character'),
  deleteWordBackward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteBackward(tr, 'word'),
  deleteSoftLineBackward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteBackward(tr, 'line'),
  deleteHardLineBackward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteBackward(tr, 'line'),
  deleteContentForward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteForward(tr, 'character'),
  deleteWordForward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteForward(tr, 'word'),
  deleteSoftLineForward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteForward(tr, 'line'),
  deleteHardLineForward: (tr, intent) => deleteRemoteTarget(tr, intent) ?? deleteForward(tr, 'line'),
  insertParagraph: (tr) => splitBlock(tr),
  insertLineBreak: (tr) => splitBlock(tr),
}

/**
 * Built-in core editing plugin, always prepended by the Editor. Priority 0 so its default
 * intent handling runs after every other plugin.
 */
export const corePlugin = definePlugin({
  name: 'core',
  priority: 0,
  commands: () => ({
    insertText:
      (text: string): Command =>
      ({ tr }) =>
        insertText(tr, text),
    deleteBackward:
      (unit: DeleteUnit = 'character'): Command =>
      ({ tr }) =>
        deleteBackward(tr, unit),
    deleteForward:
      (unit: DeleteUnit = 'character'): Command =>
      ({ tr }) =>
        deleteForward(tr, unit),
    splitBlock: (): Command => ({ tr }) => splitBlock(tr),
    selectAll: (): Command => ({ tr }) => selectAll(tr),
    // At every selection range (a selected node is replaced); each copy gets fresh ids.
    insertContent:
      (fragment: Fragment): Command =>
      ({ tr }) =>
        insertFragment(tr, sanitizeFragment(fragment, tr.registry)),
    setNodeData:
      (path: Path, partial: Data): Command =>
      ({ tr }) => {
        tr.setNodeData(path, partial)
        return tr.rejected === null
      },
    // Structural transforms at every selection range; false (and so `can()` false) when the schema
    // does not allow them.
    wrapIn:
      (type: string, data?: Data): Command =>
      ({ tr }) =>
        tr.wrap(type, data) && tr.rejected === null,
    lift: (): Command => ({ tr }) => tr.lift(),
    setBlockType:
      (type: string, data?: Data): Command =>
      ({ tr }) =>
        tr.setBlockType(type, data) && tr.rejected === null,
    // Stored-mark-only changes (caret) dispatch too: the Editor dispatches when storedMarks changed.
    toggleMark:
      (type: string, data?: Data): Command =>
      ({ tr }) =>
        toggleMark(tr, type, data) && tr.rejected === null,
    setMark:
      (type: string, data?: Data): Command =>
      ({ tr }) =>
        addMark(tr, { type, data: data ?? {} }) && tr.rejected === null,
    unsetMark:
      (type: string): Command =>
      ({ tr }) =>
        removeMark(tr, type),
  }),
  // Runs selectAll on its own tr: going through `ctx.editor.commands` would make corePlugin's
  // type depend on the Editor's command types, which are derived from corePlugin.
  keymap: (ctx) => ({
    'Mod-a': (): boolean => {
      const tr = ctx.editor.createTransaction()
      tr.meta.origin = 'command'
      if (!selectAll(tr)) return false
      if (tr.ops.length > 0) ctx.editor.dispatch(tr)
      return true
    },
  }),
  // Handled input types are consumed even when there is nothing to change (e.g. Backspace at the
  // doc start), so the browser never edits the DOM on its own; the tr is dispatched only if it changes
  // something (ops, or the stored marks alone, as for bound commands).
  onBeforeInput: (intent, ctx) => {
    if (Object.hasOwn(PASTE_INPUT, intent.inputType)) return insertTransfer(intent, ctx.editor)
    const action = Object.hasOwn(INPUT_ACTIONS, intent.inputType) ? INPUT_ACTIONS[intent.inputType] : undefined
    if (!action) return false
    // An insert intent without any text is left unhandled, so nothing is deleted.
    if (action === insertIntentText && intentText(intent) === null) return false
    const tr = ctx.editor.createTransaction()
    tr.meta.origin = 'input'
    tr.meta.inputType = intent.inputType
    if (action(tr, intent) && (tr.ops.length > 0 || tr.storedMarks !== ctx.editor.state.storedMarks)) {
      const docBefore = ctx.editor.state.doc
      ctx.editor.dispatch(tr)
      // Typed text (not composition, paste or replacement text) runs the input rules; a rule that
      // fires is dispatched as its own tr, so it is its own undo step.
      if (intent.inputType === 'insertText' && ctx.editor.state.doc !== docBefore) ctx.editor.runInputRules()
    }
    return true
  },
})
