# Plan: `@penline/divider` and `@penline/button`

Two small block atoms on the nested-content core.

## divider
- Node `divider`: `{ kind: 'block', atom: true }`, no data. HTML: `<hr>` (parse and render).
- Command `insertDivider()`: `tr.insertBlockNode` (core placement: after the caret's block, replacing an empty
  paragraph, a following textblock is created when there is none; the caret lands in it). One final `set_selection`.
- Input rule `^(---|\*\*\*|___)$`: only in an empty default block (paragraph); the marker is deleted and the
  paragraph is replaced by the divider. One undo step reverts the rule (typed text stays).
- Node-selectable like image: the core selects an atom on click; Backspace / Delete remove it (core).
- Tests: render / parse (`<hr>`, with HTMLAttributes), insert (mid doc, empty paragraph replaced, last block gets a
  paragraph after, multi-range, can()), the three input rules, rules refuse non-empty / non-paragraph blocks, node
  select + Backspace/Delete, paste of `<hr>`, undo restores doc and selection.

## button
- Node `button`: `{ kind: 'block', atom: true }`; data `{ label: string, href?: string, variant?: 'primary' | 'secondary' }`.
  `href` passes `safeHref` (http, https, mailto, tel, relative / `#` / `/`; everything else is rejected). An empty
  `href` means "no href" (it is dropped by the schema, which is how `updateButton` clears it).
- HTML out: `<a data-penline-button role="button" href data-variant>label</a>` with an href, else
  `<button data-penline-button type="button" data-variant>label</button>`.
- HTML in (stable rule): an `<a>` with `role="button"` or any `<a>` / `<button>` with `data-penline-button`. Label =
  trimmed text; an unsafe href drops the href (the button is kept); an empty label drops the node; `data-variant`
  is read when valid.
- Commands: `insertButton({ label, href?, variant? })` (invalid data: false, no ops), `updateButton(partial)` on the
  node-selected button (false when no button is node-selected).
- No navigation or action in edit mode. The React view takes `options.onAction(data)` (called by the view on click
  of the rendered button when the node is not being edited; the playground logs it).
- React view `src/react.tsx`: `ButtonView` (parts `button`, `editor`, `labelInput`, `hrefInput`, `variantSelect`;
  `classNames` too), root `<div data-penline-button-view data-selected>`; the inline editor shows only while
  node-selected. Hooks `useButton`.
- Tests: schema validation (unsafe hrefs), render / parse both tags and round trip, commands, undo, view (renders,
  editor shows when selected, label edit commits one undo step, parts / classNames, no navigation on click).

## Playground / docs
Toolbar buttons Divider and Button, a `dividerButton` story, e2e `divider.spec.ts` / `button.spec.ts`, changesets,
root README lines.
