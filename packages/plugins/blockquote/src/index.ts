/**
 * Blockquote (`@penline/blockquote`): a container of blocks (`content: 'block+'`). Renders
 * `<blockquote>` (`options.HTMLAttributes` is merged into it) and claims `<blockquote>` when parsing.
 * There is no React view, so no `data-*` attributes and no parts: style it with the `blockquote`
 * tag, as with `@penline/paragraph`.
 */
import { definePlugin, getNode, isElement, mergeAttrs, type Command, type ElementNode, type HTMLAttributes, type SelectionRange, type Transaction } from '@penline/core'
import { blockAt, blockRange } from '@penline/core/internal'

const NAME = 'blockquote'

export interface BlockquoteOptions {
  /** Extra attributes merged into the `<blockquote>`. */
  HTMLAttributes: HTMLAttributes
}

/** Whether the blocks `range` covers are direct children of a blockquote (the lift would take them out of it). */
function inQuote(tr: Transaction, range: SelectionRange): boolean {
  const br = blockRange(tr.doc, tr.registry, range)
  if (!br || br.parent.length === 0) return false
  const parent = getNode(tr.doc, br.parent)
  return isElement(parent) && parent.type === NAME
}

/**
 * Toggles the quote at every selection range (one transaction, one undo step). When every range's
 * blocks sit directly in a quote, they are lifted out of it; otherwise the ranges that are not in a
 * quote have their blocks wrapped in one (a range already in a quote is left alone, so a toggle
 * never nests a quote in a quote). Each range is judged on the document as it was. False, with no
 * ops, when the schema allows neither.
 */
function toggle(tr: Transaction): boolean {
  const ranges = tr.selection?.ranges
  if (!ranges || ranges.length === 0) return false
  const inside = ranges.map((r) => inQuote(tr, r))
  if (inside.every(Boolean)) return tr.lift() && tr.rejected === null
  tr.forEachRange((range, t, i) => {
    // Judged again on the live doc: an earlier range may have wrapped these very blocks.
    if (!inside[i] && !inQuote(t, range)) t.wrap(NAME, {}, range)
  })
  return tr.rejected === null && tr.docChanged
}

export const blockquote = definePlugin({
  name: NAME,
  options: { HTMLAttributes: {} } as BlockquoteOptions,
  node: { kind: 'block', content: 'block+' },
  commands: () => ({
    /**
     * Wraps the blocks of every range in a quote, or lifts them out when every range is in one.
     * `editor.can().toggleBlockquote()` and `isActive('blockquote')` follow the usual rules.
     */
    toggleBlockquote: (): Command => ({ tr }) => toggle(tr),
  }),
  // `Mod-Shift-b`: free (bold is `Mod-b`). Backspace at the start of a quote's first paragraph is the
  // core's (it lifts the paragraph out), so no binding for it here.
  keymap: (ctx) => ({ 'Mod-Shift-b': () => ctx.commands.toggleBlockquote() }),
  inputRules: [
    {
      // `> ` at the start of a paragraph: the marker goes and the paragraph is wrapped.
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
