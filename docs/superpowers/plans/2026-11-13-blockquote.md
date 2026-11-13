# @penline/blockquote plan

Goal: the quote container of spec 2026-11-11-nested-content-design.md §5.6, on the nested-content core.

## Node
- `blockquote`: `kind: 'block'`, `content: 'block+'`. `renderHTML` gives `<blockquote>` (`options.HTMLAttributes` merged with `mergeAttrs`);
  `parseHTML` claims `<blockquote>`. No React view: the headless default rendering is used, `data-penline-blockquote` marks the element.

## Command `toggleBlockquote`
- Per range (`forEachRange`, explicit ranges, one final `set_selection`). A range whose blocks are direct children of a `blockquote`
  is "in a quote". If every range is in one, the command lifts them (`tr.lift`); otherwise it wraps the ranges that are not in one
  (`tr.wrap('blockquote', {}, range)`). The result is valid or no ops (`can()` answers it). `isActive('blockquote')` is the core's.
- Nested quotes: only by wrapping a quote that sits in another block (not by toggling inside a quote).

## Keys and rules
- `Mod-Shift-b` toggles (free: bold is `Mod-b`). No Backspace binding: the core lifts a quote's first textblock.
- Input rule `^> $` in a paragraph: delete the typed text, wrap the paragraph.

## Tests
- unit: schema/HTML both ways; toggle wrap, lift, lift of a middle block (splits), multi-block range, multi-range, mixed ranges,
  `can()`, undo restores doc and selection; input rule + undo; keymap; Backspace and Enter-in-empty lift (core behaviour);
  paste of `<blockquote><p>a</p></blockquote>`; invalid places (no ops).
- e2e (Chromium + WebKit): `> ` creates, Enter inside, Backspace at start lifts, shortcut, paste HTML, undo.
