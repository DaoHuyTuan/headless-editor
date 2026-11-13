# @penline/blockquote plan

Goal: the quote container of spec 2026-11-11-nested-content-design.md §5.6, on the nested-content core.

## Node
- `blockquote`: `kind: 'block'`, `content: 'block+'`. `renderHTML` gives `<blockquote>` (`options.HTMLAttributes` merged with `mergeAttrs`);
  `parseHTML` claims `<blockquote>`. No React view: the headless default rendering is used and, like `@penline/paragraph`, the element carries no `data-*` attribute.

## Command `toggleBlockquote`
- Per range (`forEachRange`, explicit ranges, one final `set_selection`). A range is "in a quote" when a `blockquote` is an ancestor of
  its blocks, the same test as the core's `isActive('blockquote')`: the toggle always undoes the nearest quote.
  - Every range in a quote: lift. The covered blocks are lifted when they are direct children of the quote; when they sit deeper
    (a list inside the quote) the quote's child holding them is lifted whole (`tr.lift` with a node range, the caret kept).
    A block lifted for one range is not lifted again for another.
  - Otherwise: wrap the ranges that are not in a quote (`tr.wrap('blockquote', {}, range)`); ranges in a quote are left alone.
- Valid or no ops: where the lift or wrap is invalid (a quote directly inside an isolating node) it returns false, so `can()` answers it.
- A quote inside a list item lifts within the item; nested quotes come only from wrapping a block that already holds a quote
  (e.g. a range spanning a quote and a plain block), never from toggling inside a quote.

## Keys and rules
- `Mod-Shift-b` toggles (free: bold is `Mod-b`). No Backspace binding: the core lifts a quote's first textblock.
- Input rule `^> $` in a paragraph: delete the typed text, wrap the paragraph.

## Tests
- unit: schema/HTML both ways; toggle wrap, lift, lift of a middle block (splits), multi-block range, multi-range, mixed ranges,
  `can()`, undo restores doc and selection; input rule + undo; keymap; Backspace and Enter-in-empty lift (core behaviour);
  paste of `<blockquote><p>a</p></blockquote>`; invalid places (no ops).
- e2e (Chromium + WebKit): `> ` creates, Enter inside, Backspace at start lifts, shortcut, paste HTML, undo.
