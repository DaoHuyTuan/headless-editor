/**
 * Toggle (`@penline/toggle`): a collapsible block, HTML `<details>`; React view in `@penline/toggle/react`.
 * Three node plugins, registered together (`togglePlugins`):
 *
 * - `toggle` (`content: 'toggleSummary toggleBody'`, `data: { open }`, default open): `<details open?>`.
 * - `toggleSummary` (a textblock, `group: []`): `<summary>`.
 * - `toggleBody` (`content: 'block+'`, `group: []`): `<div data-toggle-body>`.
 *
 * Collapsing only hides the body in the view: the content stays in the document (and in `getHTML()`).
 *
 * Stable `data-*` attributes (view): `data-penline-toggle` on the root, `data-open` while open;
 * `data-penline-toggle-body` on the body view, `hidden` while its toggle is closed. HTML output:
 * `<details open><summary>…</summary><div data-toggle-body>…</div></details>` (each plugin's
 * `options.HTMLAttributes` is merged into its tag).
 */
import { z } from 'zod'
import {
  createId,
  createSelection,
  definePlugin,
  findPathById,
  getNode,
  isCollapsed,
  isElement,
  isNodeRange,
  isNodeSelection,
  mainRange,
  isText,
  mergeAttrs,
  nextPath,
  parentPath,
  pointEquals,
  toRange,
  transformPoint,
  type Command,
  type Data,
  type DeepReadonly,
  type Doc,
  type ElementNode,
  type HTMLAttributes,
  type InputIntent,
  type Node,
  type Path,
  type PluginContext,
  type Point,
  type Registry,
  type SelectionRange,
  type TextNode,
  type Transaction,
} from '@penline/core'
import { FRAGMENT_MIME, blockAt, childrenAt, fits, isBlock, parseSliceFromClipboard, typeAt, validContent } from '@penline/core/internal'

/** The `data` of a toggle node. */
export interface ToggleData {
  /** Whether the body is shown. Default `true`. */
  open: boolean
}

export interface ToggleOptions {
  /** Extra attributes merged into the tag (`<details>`, `<summary>` or the body `<div>`). */
  HTMLAttributes: HTMLAttributes
}

export interface ToggleNodeOptions extends ToggleOptions {
  /** The accessible name of a view's disclosure button (`aria-label`; `aria-expanded` gives the state). Default `'Toggle'`. */
  buttonLabel: string
}

const NAME = 'toggle'
const SUMMARY = 'toggleSummary'
const BODY = 'toggleBody'
/** The attribute marking the body `<div>` in the HTML. */
export const BODY_ATTR = 'data-toggle-body'

type ReadDoc = DeepReadonly<Doc>
type ReadEl = DeepReadonly<ElementNode>
type Ctx = PluginContext<ToggleNodeOptions, undefined>

// ---- model helpers ----

/** The element at `path` (not the root), or null when there is none. */
function elAt(doc: ReadDoc, path: Path): ReadEl | null {
  if (path.length === 0) return null
  try {
    const n = getNode(doc as Doc, path)
    return isElement(n) ? (n as ReadEl) : null
  } catch {
    return null
  }
}

const isPrefix = (a: Path, b: Path): boolean => a.length <= b.length && a.every((v, i) => v === b[i])
const caretRange = (point: Point): SelectionRange => ({ anchor: point, focus: point })

/** The paths a range lies on (a node range: its node's). */
const rangePaths = (r: SelectionRange): Path[] => (isNodeRange(r) ? [r.node!] : [r.anchor.path, r.focus.path])

/** The innermost toggle holding every path, or null. */
function toggleAround(doc: ReadDoc, paths: Path[]): Path | null {
  const first = paths[0]!
  for (let i = first.length; i >= 1; i--) {
    const pre = first.slice(0, i)
    if (paths.every((p) => isPrefix(pre, p)) && elAt(doc, pre)?.type === NAME) return pre
  }
  return null
}

/** The first editable text position below the element at `path` (descending first children), or null. */
function firstTextPoint(doc: ReadDoc, path: Path): Point | null {
  let node: DeepReadonly<Node> | null = elAt(doc, path)
  let at = path
  while (node && !isText(node)) {
    const kids: readonly DeepReadonly<Node>[] = node.children ?? []
    if (kids.length === 0) return null
    at = [...at, 0]
    node = kids[0]!
  }
  return node ? { path: at, offset: 0 } : null
}

/** The last editable text position below the element at `path` (descending last children), or null. */
function lastTextPoint(doc: ReadDoc, path: Path): Point | null {
  let node: DeepReadonly<Node> | null = elAt(doc, path)
  let at = path
  while (node && !isText(node)) {
    const kids: readonly DeepReadonly<Node>[] = node.children ?? []
    if (kids.length === 0) return null
    at = [...at, kids.length - 1]
    node = kids[kids.length - 1]!
  }
  return node && isText(node) ? { path: at, offset: node.text.length } : null
}

/** The path of the textblock holding `point`, or null. */
function textblockAt(doc: ReadDoc, registry: Registry, point: Point): Path | null {
  let path: Path | null
  try {
    path = blockAt(doc, registry, point.path, false)
  } catch {
    return null
  }
  const node = path && elAt(doc, path)
  return node && registry.isTextblock(node.type) ? path : null
}

/** Whether `node` is a textblock holding only empty texts. */
const isEmptyTextblock = (registry: Registry, node: DeepReadonly<Node> | null | undefined): boolean =>
  !!node &&
  isElement(node) &&
  registry.isTextblock(node.type) &&
  (node.children ?? []).every((c) => isText(c) && c.text === '')

/** The summary and body of the toggle `node`, or null when it is not a well-formed toggle. */
function partsOf(node: ReadEl | null): { summary: ReadEl; body: ReadEl } | null {
  const [summary, body] = node?.type === NAME ? (node.children ?? []) : []
  if (!summary || !body || !isElement(summary) || !isElement(body) || summary.type !== SUMMARY || body.type !== BODY) return null
  return { summary: summary as ReadEl, body: body as ReadEl }
}

/** Whether the toggle `node` has an empty summary and a body holding one empty textblock. */
function isEmptyToggle(registry: Registry, node: ReadEl | null): boolean {
  const parts = partsOf(node)
  if (!parts) return false
  const kids = parts.body.children ?? []
  return isEmptyTextblock(registry, parts.summary) && kids.length === 1 && isEmptyTextblock(registry, kids[0])
}

/** The summary holding both ends of `r`, with its toggle, or null. */
function summaryAt(tr: Transaction, r: SelectionRange): { toggle: Path; summary: Path } | null {
  if (isNodeRange(r)) return null
  const a = textblockAt(tr.doc, tr.registry, r.anchor)
  const b = textblockAt(tr.doc, tr.registry, r.focus)
  if (!a || !b || a.join() !== b.join() || elAt(tr.doc, a)?.type !== SUMMARY) return null
  const toggle = parentPath(a)
  return elAt(tr.doc, toggle)?.type === NAME ? { toggle, summary: a } : null
}

/** `point` mapped through the ops `tr` added since `from`, or null when it was removed. */
function mapPoint(tr: Transaction, point: Point, from: number): Point | null {
  let p: Point | null = point
  for (let i = from; p && i < tr.ops.length; i++) p = transformPoint(p, tr.ops[i]!)
  return p
}

/** A fresh empty default block (its data defaults filled in). */
const defaultBlock = (registry: Registry): ElementNode | null => registry.createAndFill(registry.defaultBlock)

/** Whether the parent of `path` accepts its children with the one at `path` replaced by `nodes`. */
function acceptsInstead(doc: ReadDoc, registry: Registry, path: Path, nodes: readonly DeepReadonly<Node>[]): boolean {
  const parent = parentPath(path)
  const siblings = childrenAt(doc, parent)
  const at = path[path.length - 1]!
  return fits(registry, typeAt(doc, parent), [...siblings.slice(0, at), ...nodes, ...siblings.slice(at + 1)])
}

// ---- structure steps (each checks first: a valid result, or no ops) ----

/**
 * Turns the textblock at `path` into a toggle: a new toggle (open) whose summary gets the textblock's
 * children (moved, so ranges keep their place) and whose body an empty default block. False (no ops)
 * when the parent does not accept a toggle there, or the summary does not accept the children.
 */
function wrapAt(tr: Transaction, path: Path): boolean {
  const { registry } = tr
  const node = elAt(tr.doc, path)
  if (!node || !registry.isTextblock(node.type) || registry.isTextOnly(node.type)) return false
  const kids = node.children ?? []
  const body = registry.createAndFill(BODY)
  if (!body || !validContent(registry, SUMMARY, kids)) return false
  const summary: ElementNode = { id: createId(), type: SUMMARY, data: {}, children: [] }
  const wrapper: ElementNode = { id: createId(), type: NAME, data: { open: true }, children: [summary, body] }
  if (!acceptsInstead(tr.doc, registry, path, [wrapper])) return false
  const at = nextPath(path)
  tr.insertNode(at, wrapper)
  if (tr.rejected !== null) return false
  for (let k = 0; k < kids.length; k++) tr.apply({ type: 'move_node', path: [...path, 0], newPath: [...at, 0, k] })
  tr.removeNode(path)
  return true
}

/**
 * Replaces the toggle at `path` with its summary as a default block, followed by the body's blocks
 * (a body holding only an empty textblock is dropped). Children are moved, so ranges keep their place.
 * False (no ops) when the parent would not accept the result.
 */
function unwrapAt(tr: Transaction, path: Path): boolean {
  const { registry } = tr
  const parts = partsOf(elAt(tr.doc, path))
  const block = defaultBlock(registry)
  if (!parts || !block) return false
  const lines = parts.summary.children ?? []
  const bodyKids = parts.body.children ?? []
  const moved = bodyKids.length === 1 && isEmptyTextblock(registry, bodyKids[0]) ? 0 : bodyKids.length
  if (!validContent(registry, block.type, lines)) return false
  if (!acceptsInstead(tr.doc, registry, path, [{ ...block, children: lines as Node[] }, ...bodyKids.slice(0, moved)])) return false
  const parent = parentPath(path)
  const at = path[path.length - 1]!
  tr.insertNode(path, { ...block, children: [] })
  if (tr.rejected !== null) return false
  // The toggle is now at `at + 1`; each body block leaves it for the place right before it.
  for (let k = 0; k < lines.length; k++) tr.apply({ type: 'move_node', path: [...parent, at + 1, 0, 0], newPath: [...path, k] })
  for (let k = 0; k < moved; k++) tr.apply({ type: 'move_node', path: [...parent, at + 1 + k, 1, 0], newPath: [...parent, at + 1 + k] })
  tr.removeNode([...parent, at + 1 + moved])
  return true
}

/** Sets `open` on the toggle at `path`; false when it already has that value (or was rejected). */
function openAt(tr: Transaction, path: Path, open: boolean): boolean {
  const node = elAt(tr.doc, path)
  if (node?.type !== NAME || node.data.open === open) return false
  tr.setNodeData(path, { open })
  return tr.rejected === null
}

/** Whether `r` has an end inside the body of the toggle at `path`. */
const inBody = (r: SelectionRange, path: Path): boolean => rangePaths(r).some((p) => isPrefix([...path, 1], p))

/**
 * Sets the toggle at `at` (else the innermost toggle of every range, each once) to `decide(open)`.
 * Ranges inside the body of a toggle it closes go to that toggle's summary end. False when no toggle
 * changed.
 */
function setOpen(tr: Transaction, decide: (open: boolean) => boolean, at?: Path): boolean {
  const closeRanges = (path: Path) => {
    const end = lastTextPoint(tr.doc, [...path, 0])
    const sel = tr.selection
    if (!end || !sel || !sel.ranges.some((r) => inBody(r, path))) return
    tr.setSelection(createSelection(sel.ranges.map((r) => (inBody(r, path) ? caretRange(end) : r)), sel.main))
  }
  if (at) {
    const node = elAt(tr.doc, at)
    if (node?.type !== NAME) return false
    const open = decide(node.data.open !== false)
    if (!openAt(tr, at, open)) return false
    if (!open) closeRanges(at)
    return true
  }
  const seen = new Map<string, boolean>()
  let did = false
  tr.forEachRange((r, t) => {
    const path = toggleAround(t.doc, rangePaths(r))
    const node = path && elAt(t.doc, path)
    if (!path || !node) return
    if (!seen.has(node.id)) {
      const open = decide(node.data.open !== false)
      const changed = openAt(t, path, open)
      did ||= changed
      seen.set(node.id, changed && !open)
    }
    if (!seen.get(node.id) || !inBody(r, path)) return
    const end = lastTextPoint(t.doc, [...path, 0])
    return end ? caretRange(end) : undefined
  })
  return did && tr.rejected === null
}

// ---- keys (per-range rules; false: the rule does not apply at that range) ----

type Rule = (tr: Transaction, r: SelectionRange) => SelectionRange | false

/**
 * Moves the caret at `point` in the summary `S` of the toggle `T` to the body start and opens the
 * toggle: at the summary end, into the body's first block when that is an empty textblock, else
 * into a new default block inserted there; elsewhere, the rest of the summary moves into a new
 * default block at the body start. The caret there, or null (no ops) when the default block cannot
 * hold the rest.
 */
function toBody(tr: Transaction, T: Path, S: Path, point: Point): Point | null {
  const { registry } = tr
  const block = defaultBlock(registry)
  if (!block) return null
  const body = [...T, 1]
  const end = lastTextPoint(tr.doc, S)
  if (end && pointEquals(point, end)) {
    openAt(tr, T, true)
    if (!isEmptyTextblock(registry, elAt(tr.doc, [...body, 0]))) tr.insertNode([...body, 0], block)
    return firstTextPoint(tr.doc, [...body, 0])
  }
  // Split the summary like the core's block split, then move the new block into the body.
  const text = getNode(tr.doc as Doc, point.path) as TextNode
  const index = point.path[S.length]!
  if (!validContent(registry, block.type, (elAt(tr.doc, S)!.children ?? []).slice(index))) return null
  let path = point.path
  let position = point.offset
  tr.apply({ type: 'split_node', path, position, properties: { marks: text.marks } })
  while (path.length > S.length + 1) {
    position = path[path.length - 1]! + 1
    path = parentPath(path)
    const inline = elAt(tr.doc, path)!
    tr.apply({ type: 'split_node', path, position, properties: { id: createId(), type: inline.type, data: inline.data as Data } })
  }
  tr.apply({ type: 'split_node', path: S, position: path[path.length - 1]! + 1, properties: { id: block.id, type: block.type, data: block.data } })
  // The new block is at T/1 and the body at T/2 (paths in the tree before the move).
  tr.apply({ type: 'move_node', path: [...T, 1], newPath: [...T, 2, 0] })
  openAt(tr, T, true)
  return firstTextPoint(tr.doc, [...body, 0])
}

/** The caret after deleting `r` (a no-op for a caret): where its start maps to. */
function deleteFirst(tr: Transaction, r: SelectionRange): Point {
  if (isCollapsed(r)) return r.anchor
  const start = toRange(r).start
  const from = tr.ops.length
  tr.deleteRange(r)
  return mapPoint(tr, start, from) ?? start
}

/**
 * Enter in a summary (a selection inside it is deleted first):
 * - empty summary of an empty toggle: unwraps it (one empty paragraph);
 * - at the start of a non-empty summary: a default block before the toggle (when the parent takes it);
 * - elsewhere: `toBody` (at the end, the caret goes to the body start; in the middle, the rest of
 *   the summary moves there). A rest the default block cannot hold stays: Enter is consumed.
 */
const enterRule: Rule = (tr, r) => {
  const at = summaryAt(tr, r)
  if (!at) return false
  const { registry } = tr
  const { toggle: T, summary: S } = at
  const point = deleteFirst(tr, r)
  if (isEmptyToggle(registry, elAt(tr.doc, T)) && unwrapAt(tr, T)) {
    const pt = firstTextPoint(tr.doc, T)
    return pt ? caretRange(pt) : false
  }
  const start = firstTextPoint(tr.doc, S)
  const end = lastTextPoint(tr.doc, S)
  const block = defaultBlock(registry)
  if (block && start && pointEquals(point, start) && !(end && pointEquals(point, end))) {
    if (acceptsInstead(tr.doc, registry, T, [block, elAt(tr.doc, T)!])) {
      const from = tr.ops.length
      tr.insertNode(T, block)
      return caretRange(mapPoint(tr, point, from) ?? point)
    }
  }
  const pt = toBody(tr, T, S, point)
  return caretRange(pt ?? point)
}

/**
 * Backspace at the start of a textblock:
 * - a summary: unwraps the toggle (`unwrapAt`);
 * - the body's first block: the caret goes to the summary end;
 * - a block right after a closed toggle: an empty textblock is removed (when its parent stays valid)
 *   and the caret goes to that toggle's summary end; never joins into the hidden body.
 */
const backspaceRule: Rule = (tr, r) => {
  if (isNodeRange(r) || !isCollapsed(r)) return false
  const { registry } = tr
  const point = r.anchor
  const B = textblockAt(tr.doc, registry, point)
  const start = B && firstTextPoint(tr.doc, B)
  if (!B || !start || !pointEquals(point, start)) return false
  const block = elAt(tr.doc, B)!
  const parent = parentPath(B)
  const parentNode = elAt(tr.doc, parent)
  if (block.type === SUMMARY && parentNode?.type === NAME) {
    const from = tr.ops.length
    if (!unwrapAt(tr, parent)) return false
    const pt = mapPoint(tr, point, from) ?? firstTextPoint(tr.doc, parent)
    return pt ? caretRange(pt) : false
  }
  const index = B[B.length - 1]!
  if (parentNode?.type === BODY && index === 0) {
    const end = lastTextPoint(tr.doc, [...parentPath(parent), 0])
    return end ? caretRange(end) : false
  }
  const prev = index > 0 ? elAt(tr.doc, [...parent, index - 1]) : null
  if (prev?.type !== NAME || prev.data.open !== false) return false
  const end = lastTextPoint(tr.doc, [...parent, index - 1, 0])
  if (!end) return false
  if (isEmptyTextblock(registry, block) && acceptsInstead(tr.doc, registry, B, [])) tr.removeNode(B)
  return caretRange(end)
}

/**
 * Delete at the end of a textblock, the mirror of `backspaceRule` around closed toggles:
 * - at the end of a closed toggle's summary: consumed, nothing changes (it would join hidden content);
 * - at the end of a block right before a closed toggle: an empty textblock is removed (when its
 *   parent stays valid) and the caret goes to that toggle's summary start; a non-empty one only moves
 *   the caret there (the summary is never pulled out of its toggle).
 */
const deleteRule: Rule = (tr, r) => {
  if (isNodeRange(r) || !isCollapsed(r)) return false
  const { registry } = tr
  const at = summaryAt(tr, r)
  if (at) {
    if (elAt(tr.doc, at.toggle)?.data.open !== false) return false
    const end = lastTextPoint(tr.doc, at.summary)
    return end && pointEquals(r.anchor, end) ? r : false
  }
  const B = textblockAt(tr.doc, registry, r.anchor)
  const end = B && lastTextPoint(tr.doc, B)
  if (!B || !end || !pointEquals(r.anchor, end)) return false
  const next = nextPath(B)
  const toggleNode = elAt(tr.doc, next)
  if (toggleNode?.type !== NAME || toggleNode.data.open !== false) return false
  if (isEmptyTextblock(registry, elAt(tr.doc, B)) && acceptsInstead(tr.doc, registry, B, [])) {
    tr.removeNode(B)
    const pt = firstTextPoint(tr.doc, [...B, 0])
    return pt ? caretRange(pt) : false
  }
  const pt = firstTextPoint(tr.doc, [...next, 0])
  return pt ? caretRange(pt) : false
}

/**
 * A key's edit: `rule` at every range where it applies, `fallback` (the editor's default edit) at the
 * others, on one tr. False when the rule applied nowhere: the tr is then discarded and the key falls
 * through to the editor.
 */
const keyEdit =
  (rule: Rule, fallback: (r: SelectionRange, tr: Transaction) => void) =>
  (tr: Transaction): boolean => {
    if (!tr.selection) return false
    let hit = false
    tr.forEachRange((r, t) => {
      const out = rule(t, r)
      if (out !== false) {
        hit = true
        return out
      }
      fallback(r, t)
    })
    return hit && tr.rejected === null
  }

const enter = keyEdit(enterRule, (r, t) => void t.splitBlock(r))
const backspace = keyEdit(backspaceRule, (r, t) => void t.deleteBackward('character', r))
const forwardDelete = keyEdit(deleteRule, (r, t) => void t.deleteForward('character', r))

/**
 * Runs `edit` on a fresh tr and dispatches it when it changed something. False when `edit` did not
 * apply or the pipeline dropped the tr (the key then falls through to the editor).
 */
function run(ctx: Ctx, edit: (tr: Transaction) => boolean): boolean {
  const tr = ctx.editor.createTransaction()
  tr.meta.origin = 'command'
  if (!edit(tr) || tr.rejected !== null) return false
  if (tr.ops.length === 0) return true
  const before = ctx.editor.state
  ctx.editor.dispatch(tr)
  return ctx.editor.state !== before
}

/**
 * Paste of blocks with one caret (or selection) in a summary. A summary holds one line, so the
 * editor's fitter would place nothing: the first textblock's inline content goes into the summary
 * at the caret, and the other blocks go to the body start (`toBody`, opening the toggle; the rest of
 * the summary after the caret follows the last pasted block, as a paragraph split would). Inline
 * content, other targets and multi-range pastes are left to the editor. Acts on the main (only) range
 * on purpose.
 */
function pasteIntoSummary(intent: InputIntent, ctx: Ctx): boolean {
  const { editor } = ctx
  const transfer = intent.dataTransfer
  const sel = editor.state.selection
  if (!transfer || !sel || sel.ranges.length !== 1 || isNodeSelection(sel)) return false
  const r = sel.ranges[0]!
  if (!summaryAt(editor.createTransaction(), r)) return false
  const { registry } = editor
  const slice = parseSliceFromClipboard(editor, {
    json: transfer.getData(FRAGMENT_MIME),
    html: transfer.getData('text/html'),
    text: transfer.getData('text/plain'),
  })
  const content = slice.content
  if (content.length === 0 || !isBlock(content[0], registry)) return false
  const tr = editor.createTransaction()
  tr.meta.origin = 'paste'
  tr.meta.inputType = intent.inputType
  let caret = deleteFirst(tr, r)
  const [first] = content
  const inline = isElement(first!) && registry.isTextblock(first.type) ? (first.children ?? []) : null
  const others = inline ? content.slice(1) : content
  if (inline && inline.length > 0) {
    tr.insertFragment(inline, caretRange(caret))
    caret = tr.selection ? mainRange(tr.selection).focus : caret
  }
  const at = summaryAt(tr, caretRange(caret))
  if (others.length > 0 && at) {
    const start = toBody(tr, at.toggle, at.summary, caret)
    if (start) tr.insertFragment(others, caretRange(start))
  }
  if (tr.rejected === null && tr.ops.length > 0) editor.dispatch(tr)
  return true
}

// ---- HTML ----

const isTag = (n: globalThis.Node, tag: string): n is HTMLElement =>
  n.nodeType === 1 && (n as HTMLElement).tagName.toLowerCase() === tag

/**
 * Puts every child of a parsed `<details>` except its first `<summary>` into one body `<div>` (an
 * existing one, or a new one), in order. Other apps write the blocks directly after the summary, and
 * the schema places only the first of them (the toggle takes a single body). The element comes from
 * the throwaway document the HTML was parsed into.
 *
 * TEMPORARY: works around a core gap (the content rule wraps the first misfit block after the
 * summary into a body and drops the text of the next ones). Remove once the core places such runs
 * into the previous wrapper.
 */
function gatherBody(el: HTMLElement): void {
  const kids = Array.from(el.childNodes)
  const summary = kids.find((n) => isTag(n, 'summary'))
  const existing = kids.find((n): n is HTMLElement => isTag(n, 'div') && n.hasAttribute(BODY_ATTR))
  const rest = kids.filter((n) => n !== summary && n !== existing)
  if (rest.every((n) => n.nodeType !== 1 && !(n.nodeType === 3 && (n.nodeValue ?? '').trim()))) return
  const body = existing ?? el.ownerDocument.createElement('div')
  body.setAttribute(BODY_ATTR, '')
  const before = existing ? rest.filter((n) => existing.compareDocumentPosition(n) & 2) : []
  for (const n of before.reverse()) body.insertBefore(n, body.firstChild)
  for (const n of rest) if (!before.includes(n)) body.appendChild(n)
  el.appendChild(body)
}

// ---- plugins ----

/**
 * The toggle node: a summary and a body, `data: { open }`.
 *
 * Commands (each at every selection range, valid or no ops, one undo step):
 * - `wrapInToggle()`: turns every textblock holding a range (both ends in it; not a text-only block)
 *   into a toggle whose summary holds its content and whose body an empty paragraph.
 * - `insertToggle()`: an empty toggle at every range: an empty textblock holding the range start
 *   becomes it, else it goes right after that textblock (never splitting it); carets in its summary.
 * - `unwrapToggle()`: the innermost toggle of every range becomes its summary as a paragraph,
 *   followed by its body's blocks (a body holding only an empty textblock is dropped).
 * - `setToggleOpen(open, at?)` / `toggleOpen(at?)`: sets or flips `open` on the toggle at path `at`,
 *   else on the innermost toggle of every range. Closing moves the ranges inside its body to the
 *   summary end.
 *
 * Keys (Enter / Shift-Enter, Backspace, Delete; `insertParagraph`, `insertLineBreak` and
 * `deleteContentBackward` / `deleteContentForward` intents too), per range, the editor's default
 * edit at the other ranges: see `enterRule`, `backspaceRule` and `deleteRule`. A paste of blocks
 * into a summary: `pasteIntoSummary`. Without node views, a click on a native `<summary>` never
 * toggles the `<details>` in the DOM alone (`onMount`). Input rule: `>> ` at the start of a paragraph
 * wraps it (`> ` is the blockquote's).
 */
export const toggle = definePlugin({
  name: NAME,
  priority: 110,
  node: { kind: 'block', content: `${SUMMARY} ${BODY}` },
  data: z.object({ open: z.boolean().default(true) }),
  options: { HTMLAttributes: {}, buttonLabel: 'Toggle' } as ToggleNodeOptions,
  commands: () => ({
    wrapInToggle: (): Command => ({ tr }) => {
      const made = new Set<string>()
      let did = false
      tr.forEachRange((r, t) => {
        if (isNodeRange(r)) return
        const a = textblockAt(t.doc, t.registry, r.anchor)
        const b = textblockAt(t.doc, t.registry, r.focus)
        // A second range in a paragraph an earlier range turned is now in that toggle's summary.
        if (!a || !b || a.join() !== b.join() || made.has(elAt(t.doc, a)!.id)) return
        if (!wrapAt(t, a)) return
        did = true
        made.add(elAt(t.doc, [...a, 0])!.id)
      })
      return did && tr.rejected === null
    },
    insertToggle: (): Command => ({ tr }) => {
      let did = false
      tr.forEachRange((r, t) => {
        const block = isNodeRange(r) ? null : textblockAt(t.doc, t.registry, toRange(r).start)
        const node = block && elAt(t.doc, block)
        if (!block || !node) return
        let path: Path | null = null
        if (isEmptyTextblock(t.registry, node) && wrapAt(t, block)) path = block
        else {
          const fresh = t.registry.createAndFill(NAME)
          if (!fresh || !acceptsInstead(t.doc, t.registry, block, [node, fresh])) return
          t.insertNode(nextPath(block), fresh)
          path = t.rejected === null ? findPathById(t.doc, fresh.id) : null
        }
        const pt = path && firstTextPoint(t.doc, [...path, 0])
        if (!pt) return
        did = true
        return caretRange(pt)
      })
      return did && tr.rejected === null
    },
    unwrapToggle: (): Command => ({ tr }) => {
      const done = new Set<string>()
      let did = false
      tr.forEachRange((r, t) => {
        const path = toggleAround(t.doc, rangePaths(r))
        const node = path && elAt(t.doc, path)
        if (!path || !node || done.has(node.id)) return
        done.add(node.id)
        const from = t.ops.length
        if (!unwrapAt(t, path)) return
        did = true
        if (isNodeRange(r)) return
        const anchor = mapPoint(t, r.anchor, from)
        const focus = mapPoint(t, r.focus, from)
        const fallback = lastTextPoint(t.doc, path)
        return anchor && focus ? { anchor, focus } : fallback ? caretRange(fallback) : undefined
      })
      return did && tr.rejected === null
    },
    setToggleOpen:
      (open: boolean, at?: Path): Command =>
      ({ tr }) =>
        setOpen(tr, () => open, at),
    toggleOpen:
      (at?: Path): Command =>
      ({ tr }) =>
        setOpen(tr, (open) => !open, at),
  }),
  keymap: (ctx) => ({
    Enter: () => run(ctx, enter),
    'Shift-Enter': () => run(ctx, enter),
    Backspace: () => run(ctx, backspace),
    Delete: () => run(ctx, forwardDelete),
  }),
  // Mobile keyboards send these without a keydown. Consumed only where a toggle rule applies.
  onBeforeInput: (intent, ctx) => {
    if (intent.inputType === 'insertParagraph' || intent.inputType === 'insertLineBreak') return run(ctx, enter)
    if (intent.inputType === 'deleteContentBackward') return run(ctx, backspace)
    if (intent.inputType === 'deleteContentForward') return run(ctx, forwardDelete)
    if (intent.inputType === 'insertFromPaste') return pasteIntoSummary(intent, ctx)
    return false
  },
  // Without a node view the toggle is a native `<details>`: a click on its `<summary>` would open or
  // close it in the DOM only (the model, the source of truth, would not change). The click still
  // places the caret (that happens on mousedown); open and close go through the commands.
  onMount: (_ctx, view) => {
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null
      const summary = target?.closest('summary')
      if (summary && summary.parentElement?.tagName.toLowerCase() === 'details' && view.root.contains(summary)) e.preventDefault()
    }
    view.root.addEventListener('click', onClick)
    return () => view.root.removeEventListener('click', onClick)
  },
  inputRules: [
    {
      match: /^>>[\s ]$/,
      handler: (_ctx, _match, range, tr) => {
        const path = textblockAt(tr.doc, tr.registry, range.start)
        if (!path || elAt(tr.doc, path)?.type !== tr.registry.defaultBlock) return false
        tr.deleteRange(range)
        return wrapAt(tr, path) && tr.rejected === null
      },
    },
  ],
  // Loaded or pasted data with an invalid `open` keeps the toggle, open.
  onInvalidData: () => ({ open: true }),
  parseHTML: [
    {
      tag: 'details',
      getData: (el) => {
        gatherBody(el)
        return { open: el.hasAttribute('open') }
      },
    },
  ],
  renderHTML: (node, { options }) => [
    'details',
    mergeAttrs(options.HTMLAttributes, { open: node.data.open !== false ? '' : undefined }),
    0,
  ],
})

/** The toggle's summary: a textblock (inline content), only inside a toggle. `<summary>`. */
export const toggleSummary = definePlugin({
  name: SUMMARY,
  node: { kind: 'block', content: 'inline', group: [] },
  options: { HTMLAttributes: {} } as ToggleOptions,
  parseHTML: [{ tag: 'summary' }],
  renderHTML: (_, { options }) => ['summary', mergeAttrs(options.HTMLAttributes, {}), 0],
})

/** The toggle's body: blocks (`block+`), only inside a toggle. `<div data-toggle-body>`. */
export const toggleBody = definePlugin({
  name: BODY,
  node: { kind: 'block', content: 'block+', group: [] },
  options: { HTMLAttributes: {} } as ToggleOptions,
  parseHTML: [{ tag: 'div', getData: (el) => (el.hasAttribute(BODY_ATTR) ? {} : false) }],
  renderHTML: (_, { options }) => ['div', mergeAttrs(options.HTMLAttributes, { [BODY_ATTR]: '' }), 0],
})

/** The three toggle plugins, to spread into an editor's `plugins`. */
export const togglePlugins = [toggle, toggleSummary, toggleBody] as const
