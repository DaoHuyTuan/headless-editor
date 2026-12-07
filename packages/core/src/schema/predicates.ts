import { getNode, isElement } from '../model/node'
import type { DeepReadonly, Doc, ElementNode, Node, Path } from '../model/types'
import type { Registry } from '../plugin/registry'

/**
 * Structural predicates on nodes and paths, shared by the transforms, the clipboard, the HTML parser,
 * the view and the plugins (through `@penline/core/internal`). The validity checks built on them
 * (`fits`, `validContent`, `validNode`…) are in `./validate`, which re-exports these.
 */

type ReadDoc = DeepReadonly<Doc> | Doc
type AnyNode = Node | DeepReadonly<Node>

/** A block-level node: an element that is not inline. Unknown element types count as blocks. */
export function isBlock(node: AnyNode | undefined, registry: Registry): boolean {
  return !!node && isElement(node) && registry.node(node.type)?.kind !== 'inline'
}

/** A container: a registered non-atom block that is not a textblock, so it holds blocks (a list, a quote, a table). */
export function isContainer(node: AnyNode | undefined, registry: Registry): boolean {
  if (!node || !isElement(node)) return false
  const spec = registry.node(node.type)
  return !!spec && spec.kind === 'block' && !spec.atom && !registry.isTextblock(node.type)
}

/** The children of the element at `path`, or of the doc at `[]`. */
export function childrenAt(doc: ReadDoc, path: Path): readonly DeepReadonly<Node>[] {
  if (path.length === 0) return doc.children as readonly DeepReadonly<Node>[]
  return (getNode(doc as DeepReadonly<Doc>, path) as DeepReadonly<ElementNode>).children ?? []
}

/** The type of the element at `path`; `'doc'` at `[]` (the owner name content checks take). */
export function typeAt(doc: ReadDoc, path: Path): string {
  return path.length === 0 ? 'doc' : (getNode(doc as DeepReadonly<Doc>, path) as DeepReadonly<ElementNode>).type
}

/**
 * The path of the nearest block on `path` (`isBlock`: unknown element types count), the node at
 * `path` itself included when `self`; null when there is none. Throws when `path` is not in `doc`.
 */
export function blockAt(doc: ReadDoc, registry: Registry, path: Path, self = false): Path | null {
  for (let depth = self ? path.length : path.length - 1; depth >= 1; depth--) {
    const p = path.slice(0, depth)
    if (isBlock(getNode(doc as DeepReadonly<Doc>, p), registry)) return p
  }
  return null
}

/** The path of the nearest block containing `path` (`blockAt`); throws when there is none. */
export function blockPathOf(doc: ReadDoc, registry: Registry, path: Path): Path {
  const out = blockAt(doc, registry, path)
  if (!out) throw new Error(`No block contains [${path}]`)
  return out
}

/** The path of the innermost block of `type` containing `path` (blocks of other types in between are passed); null when none. */
export function blockAncestorOfType(doc: ReadDoc, registry: Registry, path: Path, type: string): Path | null {
  for (let depth = path.length - 1; depth >= 1; depth--) {
    const p = path.slice(0, depth)
    const node = getNode(doc as DeepReadonly<Doc>, p)
    if (isElement(node) && node.type === type && isBlock(node, registry)) return p
  }
  return null
}

/** A stand-in element of `type`, for content checks that only read types. */
export function stub(type: string): ElementNode {
  return { id: '', type, data: {}, children: [] }
}
