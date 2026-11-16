# @penline/slash-menu plan

Goal: a behaviour-only plugin (no node) that opens a command menu when `/` is typed, on the same core suggestion API as
`@penline/mention` (`findTrigger` with the registry), plus a React popup modelled on `MentionSuggestion`.

## Plugin `slashMenu` (no node)
- Options: `trigger` (default `'/'`), `items` (an array of `SlashItem`, or `({ editor, query }) => SlashItem[]`; default
  `({ editor }) => defaultSlashItems(editor)`), `filter` (default `filterSlashItems`: case-insensitive substring of the title or a
  keyword, input order kept). Every item list (array or function result) goes through `filter`.
- `SlashItem = { id, title, description?, keywords?, group?, icon?, run(editor, range) }`.
- Opening: `findTrigger(state, { char: trigger, registry })` at the main caret, so the trigger must be at a line start (an empty
  textblock, or the start of one) or after whitespace; `/` mid-word opens nothing. Not in a text-only block (`isTextOnly`, e.g.
  a code block). Only while mounted. Items are computed when the query changes and ordered by group (first appearance).
- State (plugin state `slashMenu`): `{ open, query, range, items, index, dismissed }`, changed by meta-only trs outside history
  (as in mention): `open`, `move`, `close { dismiss }`, `run { item }`. Doc changes map `range` and `dismissed`.
- Closing: Escape (dismisses the trigger, the text stays), a space, the caret leaving the trigger, blur, unmount.
- Keys while open (keydown, unmodified, not composing): ArrowDown / ArrowUp move (wrapping), Enter and Tab run the highlighted
  item, Escape closes. With no matching item, only Escape is captured. `insertParagraph` beforeinput accepts too (Android).
- Commands: `selectSlashItem(index?)` (false when closed or out of range), `moveSlashSelection(delta)`, `closeSlashMenu()`.
- Running an item (acts on the main range on purpose): the command's tr collapses the selection to the trigger range and
  deletes it (`deleteRange`, recorded), with meta `run`; after it is committed (`onUpdate`) `item.run(editor, caret range)` is
  called, and every tr it dispatches synchronously is marked `meta.appendedTo = 'record'`, so history joins it to the delete:
  one undo step restores the `/query` text and the block. (The core has no public way to compose bound commands into one tr.)
- Arbitration with mention (`@`) and tag (`#`): there is no central registry; `findTrigger` requires the trigger at a line start or
  after whitespace, and none of these queries allow spaces, so two different one-character triggers can never both match at
  the same caret: at most one popup is open, and each plugin's keydown only acts while its own popup is open.

## `defaultSlashItems(editor)`
Items only for commands that exist on `editor.commands` (no import of the other packages):
Text (`setBlockType(defaultBlock)`), Code block (`setCodeBlock`), Quote (`toggleBlockquote`), Bullet / Numbered / Task list
(`toggle*List`), Toggle (`insertToggle`), Table (`insertTable({ rows: 3, cols: 3, withHeaderRow: true })`), Image (when the
`image` storage has `upload`: a file picker), Divider (`insertDivider`) and Button (`insertButton`) only when `can()` says yes.

## React (`@penline/slash-menu/react`)
`useSlashMenu(editor)` (open, items, groups, index, coords, select, close, listProps, itemProps) and `SlashMenu`
(`data-penline-slash-menu`, `data-open`, `data-selected`; parts `popup`, `list`, `group`, `groupLabel`, `item`, `empty`;
`role="listbox"`, `role="group"` with `aria-labelledby`, `role="option"`, `aria-selected`; the editor root gets
`aria-controls` / `aria-activedescendant` while an option is highlighted). Items' `mousedown` is prevented (a blur closes).

## Tests
- unit: opens at line start / after a space, not mid-word, not in a code block, custom trigger, filtering by title and keyword,
  function items get the query, group ordering, ArrowUp/Down wrap, Enter / Tab run, Escape closes and keeps the text and stays
  dismissed, space closes, no-match releases Enter, run deletes `/query` then runs, one undo restores text + block + selection,
  `can()` does not run, defaultSlashItems per command presence (divider/button via can()), only one popup with mention.
- React: renders groups/options with roles, aria-activedescendant, click runs, parts/classNames.
- e2e (Chromium + WebKit): `/` opens, `/quo` filters, Enter inserts a quote, Escape closes and keeps the text, `/` mid-word does
  not open, a list item runs, undo restores `/query` and the block.
