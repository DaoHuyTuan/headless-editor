/**
 * Blockquote (`@penline/blockquote`): a container of blocks (`content: 'block+'`). Renders
 * `<blockquote>` (`options.HTMLAttributes` is merged into it) and claims `<blockquote>` when parsing.
 * There is no React view, so no `data-*` attributes and no parts: style it with the `blockquote`
 * tag, as with `@penline/paragraph`.
 */
import { definePlugin, getNode, isElement, mergeAttrs, single, transformSelection, type Command, type ElementNode, type HTMLAttributes, type SelectionRange, type Transaction } from '@penline/core'
import { blockAt, blockRange, childrenAt } from '@penline/core/internal'

const NAME = 'blockquote'

export interface BlockquoteOptions {
  /** Extra attributes merged into the `<blockquote>`. */
  HTMLAttributes: HTMLAttributes
}

/** What toggling a quote off does at one range: the range to lift, and the id of the block it moves. */
interface LiftTarget {
  range: SelectionRange
  id: string
}

/**
 * The lift that undoes the nearest quote around `range` (the same quote `isActive('blockquote')`
 * sees), or null when no quote surrounds it. The blocks the range covers are lifted when they are
 * direct children of the quote; when they sit deeper (a list inside the quote) the quote's child
 * holding them is lifted whole, as a node range. Whether the lift is valid is `tr.lift`'s call.
 */
function liftTarget(tr: Transaction, range: SelectionRange): LiftTarget | null {
  const br = blockRange(tr.doc, tr.registry, range)
  if (!br) return null
  for (let depth = br.parent.length; depth >= 1; depth--) {
    const node = getNode(tr.doc, br.parent.slice(0, depth))
    if (!isElement(node) || node.type !== NAME) continue
    if (depth === br.parent.length) return { range, id: (childrenAt(tr.doc, br.parent)[br.start] as ElementNode).id }
    const child = br.parent.slice(0, depth + 1)
    return { range: { ...range, node: child }, id: (getNode(tr.doc, child) as ElementNode).id }
  }
  return null
}

/**
 * Toggles the quote at every selection range (one transaction, one undo step), always undoing the
 * nearest quote when there is one, as `isActive('blockquote')` reports it. When every range has a
 * quote around it, the blocks of each are lifted out of that quote (a list inside a quote comes
 * out whole); otherwise the ranges with no quote around them have their blocks wrapped in one (a
 * range already in a quote is left alone, so a toggle never nests a quote in a quote). Each range
 * is judged on the document as it was; a block lifted for one range is not lifted again for
 * another. False, with no ops, when the lift or the wrap is not valid (a quote directly inside an
 * isolating node, say).
 */
function toggle(tr: Transaction): boolean {
  const ranges = tr.selection?.ranges
  if (!ranges || ranges.length === 0) return false
  const first = ranges.map((r) => liftTarget(tr, r))
  if (first.every(Boolean)) {
    const lifted = new Set<string>()
    tr.forEachRange((range, t, i) => {
      const id = first[i]!.id
      const target = lifted.has(id) ? null : liftTarget(t, range)
      if (!target) return
      const from = t.ops.length
      if (!t.lift(target.range)) return
      lifted.add(id)
      // A node range is only a means to lift the quote's child: the caret stays where it was.
      if (target.range.node) {
        let sel = single(range)
        for (const op of t.ops.slice(from)) sel = transformSelection(sel, op) ?? sel
        return sel.ranges[0]
      }
    })
    return tr.rejected === null && tr.docChanged
  }
  tr.forEachRange((range, t, i) => {
    // Judged again on the live doc: an earlier range may have wrapped these very blocks.
    if (!first[i] && !liftTarget(t, range)) t.wrap(NAME, {}, range)
  })
  return tr.rejected === null && tr.docChanged
}

export const blockquote = definePlugin({
  name: NAME,
  options: { HTMLAttributes: {} } as BlockquoteOptions,
  node: { kind: 'block', content: 'block+' },
  commands: () => ({
    /**
     * Toggles the quote at every range: lifts the blocks out of the nearest quote around each range
     * when every range has one (the quote `isActive('blockquote')` reports), else wraps the blocks
     * of the ranges that have none. Valid or no ops, so `editor.can().toggleBlockquote()` is exact.
     */
    toggleBlockquote: (): Command => ({ tr }) => toggle(tr),
  }),
  // `Mod-Shift-b`: free (bold is `Mod-b`). Backspace at the start of a quote's first paragraph is the
  // core's (it lifts the paragraph out), so no binding for it here.
  keymap: (ctx) => ({ 'Mod-Shift-b': () => ctx.commands.toggleBlockquote() }),
  inputRules: [
    {
      // `> ` at the start of a paragraph: the marker goes and the paragraph is wrapped. Only the
      // default block (paragraph) qualifies: in a heading or any other block the text stays as typed.
      match: /^> $/,
      handler: (_ctx, _match, range, tr) => {
        const path = blockAt(tr.doc, tr.registry, range.start.path, true)
        if (!path || (getNode(tr.doc, path) as ElementNode).type !== tr.registry.defaultBlock) return false
        tr.deleteRange(range)
        return tr.wrap(NAME) && tr.rejected === null
      },
    },
  ],
  parseHTML: [{ tag: 'blockquote' }],
  renderHTML: (_, { options }) => ['blockquote', mergeAttrs(options.HTMLAttributes, {}), 0],
})
