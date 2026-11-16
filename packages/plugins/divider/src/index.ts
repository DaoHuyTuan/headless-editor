/**
 * Divider block (`@penline/divider`): a horizontal rule. The plugin name is `divider`; the node is a
 * block atom without data, rendered as `<hr>` (`options.HTMLAttributes` is merged in) and parsed from `<hr>`.
 *
 * Commands: `insertDivider()`, with the core's block placement (after the caret's block, replacing an
 * empty paragraph; the caret goes to the following textblock, created when there is none). Input rule:
 * `---`, `***` or `___` typed into an empty paragraph. An atom is node-selectable (a click selects
 * it, Backspace / Delete remove it) by the core; the plugin has no view.
 */
import {
  createId,
  definePlugin,
  getNode,
  isElement,
  mergeAttrs,
  type Command,
  type ElementNode,
  type HTMLAttributes,
} from '@penline/core'
import { blockAt } from '@penline/core/internal'

export interface DividerOptions {
  /** Extra attributes merged into the `<hr>`. */
  HTMLAttributes: HTMLAttributes
}

const NAME = 'divider'

export const divider = definePlugin({
  name: NAME,
  node: { kind: 'block', atom: true },
  options: { HTMLAttributes: {} } as DividerOptions,
  commands: (ctx) => ({
    /** Inserts a divider at every range (see the module doc for where it goes). */
    insertDivider:
      (): Command =>
      ({ tr }) => {
        tr.insertBlockNode({ id: createId(), type: ctx.name, data: {} })
        return tr.rejected === null && tr.docChanged
      },
  }),
  inputRules: [
    {
      // The marker is the whole text of an empty default block (paragraph): the block is replaced
      // by the divider. After text, or in any other block, it stays as typed.
      match: /^(?:-{3}|\*{3}|_{3})$/,
      handler: (ctx, _match, range, tr) => {
        const path = blockAt(tr.doc, tr.registry, range.start.path, true)
        if (!path || (getNode(tr.doc, path) as ElementNode).type !== tr.registry.defaultBlock) return false
        tr.deleteRange(range)
        // Only an empty block qualifies: text before the marker (it would not match) or after the caret stays.
        const rest = getNode(tr.doc, path) as ElementNode
        if (!(rest.children ?? []).every((c) => !isElement(c) && c.text === '')) return false
        tr.insertBlockNode({ id: createId(), type: ctx.name, data: {} })
        // Where the paragraph cannot go (the first one of a list item, which must start with a paragraph)
        // it stays and the divider lands beside it: the rule is then a no-op and the text stays as typed.
        return tr.rejected === null && (getNode(tr.doc, path) as ElementNode).type === ctx.name
      },
    },
  ],
  parseHTML: [{ tag: 'hr' }],
  renderHTML: (_, { options }) => ['hr', mergeAttrs(options.HTMLAttributes, {})],
})
