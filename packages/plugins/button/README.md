# @penline/button

A button block for [penline](https://github.com/DaoHuyTuan/headless-editor): a block atom with a label, an optional link and a variant. React node view in `@penline/button/react`.

```ts
import { button } from '@penline/button'
import { ButtonView } from '@penline/button/react'

const editor = useEditor({
  plugins: [paragraph, button],
  nodeViews: { button: ButtonView },
  pluginOptions: { button: { onAction: (data) => console.log('clicked', data) } },
})
editor.commands.insertButton({ label: 'Sign up', href: 'https://example.com', variant: 'primary' })
```

## Data

`{ label: string, href?: string, variant?: 'primary' | 'secondary' }` (the variant defaults to `primary`).
`href` is limited to `http:`, `https:`, `mailto:`, `tel:` and relative URLs (`safeHref`); an unsafe one is rejected by the schema. An empty `href` means no link (it is dropped).

## Commands

- `insertButton({ label, href?, variant? })`: inserted with the core block placement (after the caret's block, or replacing an empty paragraph; the caret goes to the following textblock). Invalid data: `false`, no ops.
- `updateButton(partial)`: merges into the node-selected button, one undo step. `href: ''` removes the link. `false` when no button is node-selected.

## HTML

- Output: `<a data-penline-button role="button" href data-variant>label</a>` with an href, else `<button data-penline-button type="button" data-variant>label</button>`. `HTMLAttributes` is merged first.
- Input (the rule): an `<a role="button">`, or any `<a>` carrying `data-penline-button`. The label is the whitespace-collapsed text (empty: the node is dropped); an unsafe href is dropped and the button kept; `data-variant` is read when valid. Plain links and plain buttons are not buttons.
- Known limit: the core HTML parser skips `<button>` elements (form controls), so a hrefless button survives a copy between penline editors (the clipboard JSON flavor) but not a trip through HTML. Give it an `<a role="button">` without `href` to round-trip.

## React view

`ButtonView` renders the button and, while node-selected, a small inline editor (label, link, style). Label and link are drafts committed on blur or Enter (one undo step), reverted on Escape; the style select commits at once.

Stable attributes: `data-penline-button-view` (root), `data-selected`, `data-penline-button-editor`; the control has `data-penline-button` and `data-variant`. Customize with `classNames` (`root`, `button`, `editor`, `labelInput`, `hrefInput`, `variantSelect`) and `parts` (replace or hide a part; `useButtonContext()` reads the state), or build your own from `useButton`.

## Clicks

Edit mode never navigates or acts: a click only selects the node. To make it act (a preview mode, an app handler), pass `pluginOptions.button.onAction`: the view calls it with the button's data on each click, and still never navigates itself.
