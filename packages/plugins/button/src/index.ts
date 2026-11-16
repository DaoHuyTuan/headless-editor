/**
 * Button block (`@penline/button`); React view in `@penline/button/react`. The plugin name is `button`.
 *
 * The node is a block atom with `data: { label, href?, variant? }`. `href` passes `safeHref` (http,
 * https, mailto, tel, relative); an empty `href` means none (the schema drops it, which is how
 * `updateButton({ href: '' })` clears it). `variant` is `'primary'` (the default) or `'secondary'`.
 *
 * HTML output: always `<a data-penline-button role="button" href? tabindex? data-variant?>label</a>`: `href`
 * only when safe, `tabindex="0"` without one, `data-variant` only for `secondary` (primary is the default).
 * `options.HTMLAttributes` is merged first, so the data-driven attributes always win. It is an `<a>`, never a
 * `<button>`, because the core HTML parser skips `<button>` elements (the React view's real `<button>` for a
 * hrefless button is not HTML output).
 *
 * HTML input (the stable rule): an `<a>` with `role="button"`, or any `<a>` carrying `data-penline-button`. The label is the whitespace-collapsed text (an empty label drops the node),
 * an unsafe href is dropped (the button stays), `data-variant` is read when valid. Plain links and
 * plain `<button>`s are not buttons.
 *
 * Edit mode never navigates or acts: the node is a block atom, so a click selects it. An app that
 * wants the button to do something passes `options.onAction`, which the React view calls on every click of
 * the rendered button (with its data; the click never navigates, whatever it is); without a view it
 * is unused.
 */
import { z } from 'zod'
import {
  createId,
  definePlugin,
  getNode,
  isNodeSelection,
  mainRange,
  mergeAttrs,
  type Command,
  type Data,
  type ElementNode,
  type HTMLAttributes,
} from '@penline/core'
import { safeHref } from './href-policy'

export { safeHref } from './href-policy'

export type ButtonVariant = 'primary' | 'secondary'

/** The `data` of a button node. */
export interface ButtonData {
  label: string
  href?: string
  variant?: ButtonVariant
}

export interface ButtonOptions {
  /** Extra attributes merged into the `<a>` / `<button>`. */
  HTMLAttributes: HTMLAttributes
  /** Called by the React view, with the data, on each click of the rendered button (which never navigates). Edit mode does nothing by default. */
  onAction: ((data: ButtonData) => void) | undefined
}

const VARIANTS: readonly ButtonVariant[] = ['primary', 'secondary']
const isVariant = (v: unknown): v is ButtonVariant => VARIANTS.includes(v as ButtonVariant)
const NAME = 'button'

/** The data an element of HTML stands for, or false (an empty label). */
function readData(el: HTMLElement): Data | false {
  const label = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (label === '') return false
  const data: Data = { label }
  const href = el.tagName === 'A' ? safeHref(el.getAttribute('href') ?? '') : null
  if (href !== null) data.href = href
  const variant = el.getAttribute('data-variant')
  if (isVariant(variant)) data.variant = variant
  return data
}

export const button = definePlugin({
  name: NAME,
  node: { kind: 'block', atom: true },
  data: z
    .object({
      label: z.string(),
      // The href policy is part of the schema: unsafe hrefs never reach stored data.
      href: z
        .string()
        .refine((h) => h === '' || safeHref(h) !== null, 'Unsafe button href')
        .optional(),
      variant: z.enum(['primary', 'secondary']).optional(),
    })
    .transform(({ href, ...rest }): ButtonData => (href === undefined || href === '' ? rest : { ...rest, href })),
  options: { HTMLAttributes: {}, onAction: undefined } as ButtonOptions,
  commands: (ctx) => ({
    /**
     * Inserts a button at the selection with the core's block placement (after the caret's block, replacing
     * an empty paragraph; the caret goes to the following textblock). False, with no ops, for invalid data.
     */
    insertButton:
      (data: ButtonData): Command =>
      ({ tr }) => {
        const result = tr.registry.validateData(ctx.name, data as unknown as Data)
        if (!result.ok) return false
        tr.insertBlockNode({ id: createId(), type: ctx.name, data: result.data })
        return tr.rejected === null && tr.docChanged
      },
    /**
     * Merges `partial` into the node-selected button (one undo step); `href: ''` removes the href. False,
     * with no ops, when no button is node-selected or the result is invalid. Acts on the main range on purpose:
     * a node selection is always the only range.
     */
    updateButton:
      (partial: Partial<ButtonData>): Command =>
      ({ tr }) => {
        const sel = tr.selection
        if (!sel || !isNodeSelection(sel)) return false
        const path = mainRange(sel).node!
        const node = getNode(tr.doc, path) as ElementNode
        if (node.type !== ctx.name) return false
        tr.setNodeData(path, partial as unknown as Data)
        return tr.rejected === null && tr.docChanged
      },
  }),
  parseHTML: [
    {
      tag: 'a',
      priority: 60,
      getData: (el) => (el.getAttribute('role') === 'button' || el.hasAttribute('data-penline-button') ? readData(el) : false),
    },
  ],
  // Always an <a>: the core HTML parser skips <button> elements, so an <a role="button"> is what round-trips.
  renderHTML: (n, { options }) => {
    const { label, href, variant } = n.data
    const safe = typeof href === 'string' ? safeHref(href) : null
    return [
      'a',
      mergeAttrs(options.HTMLAttributes, {
        'data-penline-button': '',
        role: 'button',
        href: safe ?? undefined,
        tabindex: safe === null ? '0' : undefined,
        // The default (primary) is left out; parsing gives it back.
        'data-variant': variant === 'secondary' ? 'secondary' : undefined,
      }),
      typeof label === 'string' ? label : '',
    ]
  },
})
