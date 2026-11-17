import { createId } from '../model/id'
import { editableTextEntries, isOpaque } from '../model/editable'
import { getNode, isElement, isText } from '../model/node'
import { comparePath, isAncestorPath, nextPath, parentPath } from '../model/path'
import type { Data, DeepReadonly, ElementNode, Mark, Node, Path, Point } from '../model/types'
import { blockPathOf, childrenAt, fits, isBlock, repeatedTypes, stub, typeAt } from '../schema/validate'
import { split } from './structure'
import { caret, readBlock, splitBlockAt, toBlockOffset, type StepResult } from './text'
import type { Transaction } from './transaction'

/**
 * Placing blocks (spec §5.3): where a block node goes at a caret or in place of a selected node,
 * following the content match: in the caret's parent, next to the child of the nearest ancestor
 * that accepts it (`insertAbove`, `insertAboveNode`), or wrapped into the containers the parent
 * needs (`wrapToFit`); and the node the code creates at a position (`defaultNodeAt`).
 */

/** Whether the element holds nothing but empty texts. */
export function isEmptyBlock(node: DeepReadonly<ElementNode>): boolean {
  return (node.children ?? []).every((c) => isText(c) && c.text === '')
}

/** Path (relative to `node`) of its first text leaf, depth first; null when it has none. */
export function firstTextPath(node: DeepReadonly<Node>): Path | null {
  if (isText(node)) return []
  const kids = node.children ?? []
  for (let i = 0; i < kids.length; i++) {
    const inner = firstTextPath(kids[i]!)
    if (inner) return [i, ...inner]
  }
  return null
}

/**
 * Whether the element (or doc) at `parent` would hold valid content with its children
 * `[index, index + removed)` replaced by `nodes`. Also true when it has no content match (opaque)
 * or its content is not valid already, so documents the schema does not describe keep today's edits.
 */
export function acceptsAt(tr: Transaction, parent: Path, index: number, removed: number, nodes: readonly Node[]): boolean {
  const { registry } = tr
  const type = typeAt(tr.doc, parent)
  const match = registry.contentMatch(type)
  if (!match) return true
  // Content repeating one set of types (the doc's `block+`): nodes of that set keep valid content
  // valid wherever they go, and invalid content is accepted anyway, so the children need no
  // reading. Keeps a split or an insert at the root of a large flat doc O(1).
  const repeated = repeatedTypes(match)
  const kids = childrenAt(tr.doc, parent)
  if (
    repeated &&
    (match.validEnd || kids.length - removed + nodes.length > 0) &&
    nodes.every((n) => (isText(n) ? repeated.has('text') : !registry.node(n.type) || repeated.has(n.type)))
  )
    return true
  if (!fits(registry, type, kids)) return true
  return fitsWith(tr, parent, index, removed, nodes)
}

/** `acceptsAt` without its leniency: the content match of the element at `parent` must hold the result. */
export function fitsWith(tr: Transaction, parent: Path, index: number, removed: number, nodes: readonly Node[]): boolean {
  const type = typeAt(tr.doc, parent)
  if (!tr.registry.contentMatch(type)) return false
  const kids = childrenAt(tr.doc, parent)
  return fits(tr.registry, type, [...kids.slice(0, index), ...nodes, ...kids.slice(index + removed)])
}

/**
 * `insertBlockNode` above the caret's parent (see there): `node` goes next to the child of the
 * nearest ancestor accepting it that holds the caret, before or after it when the caret is at its
 * very start or end, else between its halves once it is split at `point`. An empty textblock is
 * never split with its ancestors (it would leave an empty copy behind): only the levels where it
 * is at a very start or end are tried. Ancestors above an isolating node are not tried. Returns
 * where `node` went, null when no ancestor accepts it (no ops), or false when `node` was rejected.
 */
function insertAbove(
  tr: Transaction,
  node: ElementNode,
  point: Point,
  blockPath: Path,
  atBlockStart: boolean,
  atBlockEnd: boolean,
): Path | null | false {
  const depth = blockPath.length
  const empty = atBlockStart && atBlockEnd
  for (let k = depth - 1; k >= 1; k--) {
    const child = blockPath.slice(0, k)
    if (tr.registry.isIsolating(typeAt(tr.doc, child))) return null
    const ancestor = parentPath(child)
    const i = child[k - 1]!
    const below = blockPath.slice(k)
    const atStart = atBlockStart && below.every((j) => j === 0)
    const atEnd = atBlockEnd && below.every((j, n) => j === childrenAt(tr.doc, blockPath.slice(0, k + n)).length - 1)
    let at: Path
    if (atStart || atEnd) {
      at = [...ancestor, atEnd ? i + 1 : i]
      if (!fitsWith(tr, ancestor, at[at.length - 1]!, 0, [node])) continue
    } else {
      if (empty || !fitsWith(tr, ancestor, i + 1, 0, [node, stub(typeAt(tr.doc, child))])) continue
      // The textblock and its ancestors up to `child` are split at the caret (no ops when not valid).
      if (!split(tr, point, depth - k + 1)) continue
      at = [...ancestor, i + 1]
    }
    tr.insertNode(at, node)
    return tr.rejected !== null ? false : at
  }
  return null
}

/**
 * `replaceSelectedNode({ node })` above the selected node's parent: the node at `path` is removed
 * and `node` goes next to the child of the nearest ancestor accepting it that holds `path`, as
 * `insertAbove` places it at a caret: before or after that child when `path` is at its very start
 * or end, else between its halves once the elements from the selected node's parent up to that
 * child are split where the selected node was. Everything is checked first (the parent stays
 * valid without the selected node, each half matches its content); ancestors above an isolating
 * node are not tried. Returns where `node` went, null when no ancestor accepts it (no ops), or
 * false when `node` was rejected.
 */
export function insertAboveNode(tr: Transaction, node: ElementNode, path: Path): Path | null | false {
  const { registry } = tr
  const parent = parentPath(path)
  const index = path[path.length - 1]!
  if (!fitsWith(tr, parent, index, 1, [])) return null
  for (let k = path.length - 1; k >= 1; k--) {
    const child = path.slice(0, k)
    if (registry.isIsolating(typeAt(tr.doc, child))) return null
    const ancestor = parentPath(child)
    const i = child[k - 1]!
    const below = path.slice(k)
    const atStart = below.every((j) => j === 0)
    const atEnd = below.every((j, n) => j === childrenAt(tr.doc, path.slice(0, k + n)).length - 1)
    if (atStart || atEnd) {
      const at = [...ancestor, atEnd ? i + 1 : i]
      if (!fitsWith(tr, ancestor, at[at.length - 1]!, 0, [node])) continue
      tr.insertNode(at, node)
      if (tr.rejected !== null) return false
      // Inserted before `child`, the selected node moved one place along with it.
      tr.removeNode(atEnd ? path : [...ancestor, i + 1, ...below])
      return at
    }
    if (!fitsWith(tr, ancestor, i + 1, 0, [node, stub(typeAt(tr.doc, child))])) continue
    // The halves of each element split, from the selected node's parent up to `child`.
    let valid = true
    for (let level = path.length - 1; level >= k && valid; level--) {
      const owner = path.slice(0, level)
      const type = typeAt(tr.doc, owner)
      const kids = childrenAt(tr.doc, owner)
      const c = path[level]!
      const [left, right] =
        level === path.length - 1
          ? [kids.slice(0, c), kids.slice(c + 1)]
          : [kids.slice(0, c + 1), [stub(typeAt(tr.doc, path.slice(0, level + 1))), ...kids.slice(c + 1)]]
      valid =
        !!registry.contentMatch(type) &&
        !registry.isIsolating(type) &&
        left.length > 0 &&
        right.length > 0 &&
        fits(registry, type, left) &&
        fits(registry, type, right)
    }
    if (!valid) continue
    tr.removeNode(path)
    for (let level = path.length - 1; level >= k; level--) {
      const owner = path.slice(0, level)
      const el = getNode(tr.doc, owner) as DeepReadonly<ElementNode>
      const position = level === path.length - 1 ? index : path[level]! + 1
      tr.apply({ type: 'split_node', path: owner, position, properties: { id: createId(), type: el.type, data: el.data as Data } })
    }
    const at = [...ancestor, i + 1]
    tr.insertNode(at, node)
    return tr.rejected !== null ? false : at
  }
  return null
}

/**
 * The node the code creates at child `index` of the element (or doc) at `parent` (replacing
 * `removed` children there): `createAndFill` of the default type of that position (the first
 * auto-creatable type its content match expects there), else of the next type it expects, that
 * keeps the parent's content valid and holds a text (a textblock only, with `textblock`). Without
 * a content match there, or such a type, the default block (as in a flat doc, where both are it).
 */
export function defaultNodeAt(tr: Transaction, parent: Path, index: number, removed = 0, textblock = false): ElementNode {
  const { registry } = tr
  const match = registry.contentMatch(typeAt(tr.doc, parent))
  const kids = childrenAt(tr.doc, parent)
  const known = (t: string) => t === 'text' || !!registry.node(t)
  const state = match?.matchTypes(
    kids.slice(0, index).map((k) => (isText(k) ? 'text' : k.type)),
    known,
  )
  if (state) {
    const types = new Set([...(state.defaultType ? [state.defaultType] : []), ...state.edges.map((e) => e.type)])
    for (const type of types) {
      if (type === 'text' || (textblock && !registry.isTextblock(type))) continue
      if (!acceptsAt(tr, parent, index, removed, [stub(type)])) continue
      const node = registry.createAndFill(type)
      if (node && firstTextPath(node)) return node
    }
  }
  return registry.createAndFill(registry.defaultBlock)!
}

/** `node` (an element created by the code, not shared) with its first text set to `text` and `marks`. */
export function withText(node: ElementNode, text: string, marks: Mark[]): ElementNode {
  const path = firstTextPath(node)
  if (!path) return node
  let parent = node
  for (const i of path.slice(0, -1)) parent = parent.children![i] as ElementNode
  parent.children![path[path.length - 1]!] = { text, marks }
  return node
}

/** Inserts the default node of the position `at` (`defaultNodeAt`) there and returns the start of its first text. */
export function insertDefaultNode(tr: Transaction, at: Path): Point {
  const node = defaultNodeAt(tr, parentPath(at), at[at.length - 1]!)
  tr.insertNode(at, node)
  return { path: [...at, ...firstTextPath(node)!], offset: 0 }
}

/**
 * `node` wrapped into the containers the content match of the element (or doc) at `parent` needs
 * to hold it at child `index` (`findWrapping`; replacing `removed` children), each completed with
 * what its content lacks after the inner one (`createAndFill`), when the parent then stays valid.
 * Null when there is no such wrapping (or `node` fits there already).
 */
export function wrapToFit(tr: Transaction, parent: Path, index: number, removed: number, node: ElementNode): ElementNode | null {
  const { registry } = tr
  const match = registry.contentMatch(typeAt(tr.doc, parent))
  if (!match) return null
  const known = (t: string) => t === 'text' || !!registry.node(t)
  const kids = childrenAt(tr.doc, parent)
  const state = match.matchTypes(
    kids.slice(0, index).map((k) => (isText(k) ? 'text' : k.type)),
    known,
  )
  const chain = state?.findWrapping(node.type)
  if (!chain || chain.length === 0) return null
  let inner: ElementNode = node
  for (let k = chain.length - 1; k >= 0; k--) {
    const type = chain[k]!
    const result = registry.validateData(type, {})
    const rest = registry.contentMatch(type)?.matchTypes([inner.type], known)?.fillBefore([], true, known)
    if (!result.ok || !rest) return null
    const children: Node[] = [inner]
    for (const t of rest) {
      const filled = t === 'text' ? { text: '', marks: [] } : registry.createAndFill(t)
      if (!filled) return null
      children.push(filled)
    }
    inner = { id: createId(), type, data: result.data, children }
  }
  return acceptsAt(tr, parent, index, removed, [inner]) ? inner : null
}

/**
 * The start of the first editable text after the node at `path` (texts inside it excluded); when
 * none follows, or a block-level node is directly followed by an opaque block (the caret would skip
 * past it), the default node of the position right after the node is inserted there and its start
 * returned. The caret does not leave the node's nearest isolating ancestor (a table cell) either:
 * when the next text lies outside it, the default node goes right after the node, if its parent
 * accepts one there.
 */
export function caretAfterNode(tr: Transaction, path: Path): Point {
  const node = getNode(tr.doc, path)
  const blockLevel = isBlock(node, tr.registry)
  const parent = parentPath(path)
  const siblings = parent.length === 0 ? tr.doc.children : ((getNode(tr.doc, parent) as ElementNode).children ?? [])
  const index = path[path.length - 1]!
  const next = siblings[index + 1]
  if (blockLevel && next && isElement(next) && isOpaque(next, tr.registry)) return insertDefaultNode(tr, nextPath(path))
  for (const [, p] of editableTextEntries(tr.doc, tr.registry)) {
    if (comparePath(p, path) <= 0) continue
    const isolating = blockLevel ? isolatingAncestor(tr, path) : null
    if (isolating && !isAncestorPath(isolating, p) && acceptsAt(tr, parent, index + 1, 0, [defaultNodeAt(tr, parent, index + 1)]))
      return insertDefaultNode(tr, nextPath(path))
    return { path: p, offset: 0 }
  }
  return insertDefaultNode(tr, nextPath(path))
}

/** The path of the nearest isolating element (`NodeSpec.isolating`) holding the node at `path`, or null. */
function isolatingAncestor(tr: Transaction, path: Path): Path | null {
  for (let at = parentPath(path); at.length > 0; at = parentPath(at)) {
    if (tr.registry.isIsolating(typeAt(tr.doc, at))) return at
  }
  return null
}

/** `insertBlockNodeStep` at a caret `point` (see `insertBlockNode`): false, with no ops, when `node` fits nowhere. */
export function placeBlock(tr: Transaction, node: ElementNode, point: Point): StepResult {
  const blockPath = blockPathOf(tr.doc, tr.registry, point.path)
  const blockNode = getNode(tr.doc, blockPath) as ElementNode
  const block = readBlock(tr, blockPath)
  const offset = toBlockOffset(block, point)
  const empty = isEmptyBlock(blockNode)
  const parent = parentPath(blockPath)
  const index = blockPath[blockPath.length - 1]!
  type Where = 'replace' | 'before' | 'after' | 'split'
  const slot = (where: Where) =>
    where === 'replace'
      ? { index, removed: 1, kids: [] }
      : where === 'before'
        ? { index, removed: 0, kids: [] }
        : where === 'after'
          ? { index: index + 1, removed: 0, kids: [] }
          : { index: index + 1, removed: 0, kids: [stub(blockNode.type)] }
  // Where it may go in the block's parent: in place of an empty block (else after it, else before
  // it), before the block, after it, or between its halves.
  const options: Where[] = empty
    ? ['replace', 'after', 'before']
    : offset === 0
      ? ['before']
      : offset === block.text.length
        ? ['after']
        : ['split']
  let where = options.find((w) => {
    const s = slot(w)
    return acceptsAt(tr, parent, s.index, s.removed, [node, ...s.kids])
  })
  if (!where) {
    const above = insertAbove(tr, node, point, blockPath, offset === 0, offset === block.text.length)
    if (above === false) return false
    if (above) return caret(caretAfterNode(tr, above))
    where = options[0]!
    const s = slot(where)
    const wrapped = wrapToFit(tr, parent, s.index, s.removed, node)
    if (!wrapped || (s.kids.length > 0 && !acceptsAt(tr, parent, s.index, 0, [wrapped, ...s.kids]))) return false
    node = wrapped
  }
  let at: Path
  if (where === 'replace') {
    tr.insertNode(blockPath, node)
    if (tr.rejected !== null) return false
    tr.removeNode(nextPath(blockPath))
    return caret(caretAfterNode(tr, blockPath))
  }
  if (where === 'before') {
    at = blockPath
  } else if (where === 'after') {
    at = nextPath(blockPath)
  } else {
    splitBlockAt(tr, point, blockPath, { id: createId(), type: blockNode.type, data: blockNode.data })
    at = nextPath(blockPath)
  }
  tr.insertNode(at, node)
  if (tr.rejected !== null) return false
  return caret(caretAfterNode(tr, at))
}
