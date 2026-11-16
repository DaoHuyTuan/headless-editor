# Italic and strike marks

Goal: two mark packages, `@penline/italic` and `@penline/strike`, modelled exactly on `@penline/bold`.

## Marks
- `italic` renders `<em>`; `options.HTMLAttributes` via `mergeAttrs`. Parses `em`, `i` (both unless `font-style: normal`) and the style `font-style: italic|oblique`.
- `strike` renders `<s>`. Parses `s`, `del`, `strike` and the style `text-decoration(-line)` containing `line-through`.
- No React part (no UI of their own). Mark order is the registration order (bold, italic, strike), so output nests `<strong><em><s>`.

## Commands, keys, rules
- `toggleItalic` / `setItalic` / `unsetItalic`; `Mod-i`; `onBeforeInput` `formatItalic`; input rules `*text*` and `_text_`.
- `toggleStrike` / `setStrike` / `unsetStrike`; `Mod-Shift-s` (free: taken are `Mod-Shift-b/7/8/9`); `formatStrikeThrough`; input rule `~~text~~`.
- Commands call the core marks API (`tr.toggleMark/addMark/removeMark`): multi-range, valid-or-no-ops, undo restores selection. No selection: the command reports false.
- Input rules: the opening marker must not follow the marker char or (for `*`/`_`) a word char; the content starts and ends with a non-space. `*` does not clash with the list `* ` rule (content cannot start with a space) nor with `**bold**` (a `*` after a `*` never opens an italic). The handler deletes both markers, marks the inside, and clears the mark from the stored marks so typing continues plain. One undo reverts the rule and keeps the typed text.

## Tests
- Unit per package: toggle/set/unset, multi-range, stored mark at a caret, key, `formatX` intent, serialize, parse variants (and the `normal` negatives), HTMLAttributes (configure, setPluginOptions), no selection, input rules (fire, no fire in a code block / with spaces / with extra markers, undo, list clash), type tests. Italic+strike+bold nesting round-trips.
- e2e `apps/playground/e2e/italic-strike.spec.ts`: shortcuts, input rules, toolbar, paste `<i>`/`<del>`, undo.
- Playground: toolbar I and S next to Bold; story "Marks".
