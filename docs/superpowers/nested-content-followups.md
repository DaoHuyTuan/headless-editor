# Nested content: followups

Collected from the per-task and final reviews of the nested-content core (branch `feat/nested-content`,
plan `docs/superpowers/plans/2026-11-11-nested-content-core.md`). Items fixed before merge are not listed.

## Container plugins

### Table

- `deleteRow` / `deleteColumn` with two ranges whose row (or column) spans overlap may delete a row twice: the
  per-range steps dedupe nothing for spans (untested).
- The `penlineCaption` row data key (the `<caption>` marker) is internal and reserved: a row whose data sets it
  has its blocks moved out before the table.
- The normalize hook costs O(rows) per keystroke inside a table (the table is an ancestor of every edit in it, so
  `extractCaptions` and `padRows` scan its rows each time).
- `colspan` / `rowspan` are not preserved: spanned cells parse as single cells and ragged rows are padded.
- Tab in a list item inside a cell: the list wins by priority (items 130, table 120). With nothing to sink (a
  first item) a single range falls through to the table (next cell), but with several ranges (one caret in a
  cell's list item, one in a cell paragraph) the list takes Tab for all of them, so nothing moves to the next cell.
  The fall-through applies to any isolating ancestor: one whose plugin has no Tab would let focus leave the editor
  (only table cells are isolating today).
- `removeTable` (via `acceptsAt`) removes the table with no filler when its parent's content is already invalid or
  has no content match (before, a default block was added when the result was invalid); untested.
- Firefox is not in the e2e suite (table DOM input checked in Chromium and WebKit only).

### Toggle

- `refreshSelection` has no "force" option, so `ToggleBodyView` keeps a manual WebKit re-select after opening.
- A multi-range paste into a summary is not handled specially.
- A stray `<summary>` (outside a `<details>`, or a second one) becomes a nested toggle.

### List

- The flat `aria-level` markup some apps write for nested lists is not rebuilt into nesting.
- The task checkbox's `aria-labelledby` needs an id on the core content element (not provided yet).
- HTML pasted into a list of another type nests as a list in the item instead of joining or converting.
- Mixed list + quote pasted into a list item splits the caret's list around the quote.

### Blockquote

- None beyond the general items here.

## Simple plugins (italic, strike, link, divider, button, tag, slash menu)

Next core branch, before more plugins copy these:
- ~~**Shared suggestion helper.**~~ Done (`feat/core-suggestion`, plan `plans/2026-11-17-suggestion.md`):
  `defineSuggestion` in core, `useSuggestionPopup` + `SuggestionPopupParts` in `@penline/react`; mention, tag and
  slash-menu migrated.
- ~~**Non-inclusive marks.**~~ Done (`feat/core-marks-url`): `MarkSpec.inclusive`, the link mark uses it.
- ~~**`safeUrl`.**~~ Done (`feat/core-marks-url`): `safeUrl` / `urlScheme` / `normalizeUrlScheme` in core.
- ~~**One undo step for several commands.**~~ Done (`feat/core-chain`): `editor.chain()`, `editor.joinHistory(fn)`,
  `tr.meta.historyJoin`, `props.commands`. slash-menu runs `command` items on the `/query`-deleting tr (a failing item
  dispatches nothing) and `run` items in `joinHistory` (`feat/core-gaps`); no dispatch wrapper, no `appendedTo`.
- **Placement.** ~~A block atom inserted as the only child of a table cell leaves the caret outside the cell~~ (done,
  `feat/core-marks-url`: `caretAfterNode` keeps the caret in the nearest isolating ancestor); `insertDivider` in an
  empty first list-item paragraph gives `[p(''), divider, p('')]`.

Leftovers of those branches:
- `safeUrl` refuses a relative path whose first segment contains `:` (it reads as a scheme); write `./10:30`.
- code-block: `acceptsCodeBlock` is O(siblings) per call.
- `TrCommands` arguments are untyped; a typed `command()` step is possible through `CommandProps<EditorCommands<P>>`.
- `marksAt` without a registry keeps inclusive semantics for every mark (internal callers only).
- Suggestion: a misnamed `config.commands` entry is reported once in dev mode only; production still swallows the
  keys silently (no registration-time check).

Plugin gaps:
- ~~code-block: `setCodeBlock` reports it applies in a toggle summary but produces nothing~~ (done: it checks `fits`;
  it is now also false in the paragraph a list item requires first, which used to give `[p(''), codeBlock]`).
- link: `data-penline-link` appears in getHTML and clipboard HTML; the preview popover's Edit/Remove are not reached
  by Tab (portaled) and Escape on them does nothing; Escape in the editor while the preview shows may swallow another
  popup's Escape.
- tag: `#foo(1)` creates `foo(1` (a trailing `)` is stripped); `#bug.` still offers "Create bug" next to an item `bug.`.
- italic/strike: `markInputRule` with mark data is untested; the lookbehind needs Safari 16.4+.
- slash-menu: main caret only; opens at the start of any line, not only an empty one.

## Schema and automaton

- A group with the same name as a node type is silently shadowed by the node (`expand` checks `nodes.has` first).
  Throw at construction.
- `validContent`/`validNode` check `
` on the owner's direct texts only: a text-only inline element inside a rich
  textblock may keep a `
` that rule 11 would split, so `isValidDoc` can call a doc valid that normalization changes.
- `ContentMatch.edges` is typed mutable (should be `readonly`).
- No cap on `{n,m}` expansion; `stateFor` recurses once per DFA state (long counted chains can overflow). Cap at
  e.g. 1000 with a `SyntaxError`, or make it iterative.
- JSDoc: an unknown type takes the state's first edge (greedy wildcard). In sequences such as
  `'heading paragraph*'`, `[mystery, heading]` misfits the heading; a set-of-states wildcard would fix it.
- Tests: `fillBefore(…, toEnd: false)`; a cyclic `fillBefore` through creatable types; the cycle test's timeout
  cannot catch a synchronous hang (the fixpoint prevents it today).
- Error wording repeats the type as the plugin name (`registry.ts` ~280).
- `createAndFill` of inline content that excludes text (`'mention*'`) gives `children: []`.
- Mark names in `marks` are not validated against registered marks (documented).
- `wrap` requires `validEnd` while `findWrapping` accepts completable chains (a wrapper needing fill is refused).

## Normalization

- Hoisting an only-child atom out of a container leaves an empty refilled container
  (`box > [img]` → `img, box > p('')`). Remove the container instead.
- Consecutive misfit paragraphs in a list each get their own `listItem`, while paste's `wrapRun` groups them.
- Rules 3/4/6 loop over container children (harmless); rules 3, 4, 6, 9 and 10 still walk the whole doc per fix
  (as before this branch).
- No test for `drop()` with `\n` text and rule 11.
- Step 3 wraps one misfit at a time; the following misfits join the wrapper through step 3b (one move each)
  instead of a greedy wrap of the whole run (fine, a few more ops).
- `drop()` of a container (not a textblock) keeps its text but not its marks (`nodeText`); unreachable so far,
  since a container is unwrapped first.
- `appendToPrevious`'s textblock clause tests `(inlineWrapping(state)?.length ?? 0) !== 1`: an empty chain
  (inline content accepted in place, no wrapper) would still pull the textblock into the previous container.
  Unreachable today (the fuzz never hit it); tighten to `=== null || length > 1`.
- A pasted container is repaired only when a child misfits (`shapeFits`); a head or tail cut off by an open
  slice edge is left to the fitter, as before.
- Misplaced JSDoc of the rule-10 helper (pre-existing).

## Editing commands

- `canWrap`/`canLift` are approximate (some range could change); say so in JSDoc.
- Multi-range `wrap`: inner wrapper data is still validated per range; `wrap` sets `tr.rejected` for invalid outer
  data even when no range could be wrapped.
- `fillMissing`/`missingContent` tries the front fill first even on a chain whose tail was cut (stale caret in exotic
  grammars).
- `planNestedDelete` takes 8 positional parameters (use an options object).
- Failed dry runs consume ids from the generator (document it in `recordIds`); a replay that diverged from its dry
  run would leave partial ops (add a dev-mode throw).
- `insertAboveNode` is less eager than the caret walk at index 0.
- `isInlineOpaque` now treats an unknown element as opaque in text-only blocks too (untested).
- `isActive` on an atom node selection reports the neighbouring block (pre-existing).
- `replaceNodeStep` with an inline node selection inserts a default block inside the textblock (pre-existing).
- Test gaps: `setBlockType` skip / explicit range / multi-range parity; `lift` explicit and multi-range; `join` seam
  marks; multi-range undo; two nested-delete tests without undo checks; the fallback's "text-only invalid → no ops"
  branch; rule 3 with an opaque node inside the previous container; Enter lift + split across ranges; nested `isActive`
  data mismatch and same-type ancestors.

## Paste and clipboard

- A lone one-item list whose item ends in a nested list, pasted into a list item, leaves the trailing text as a
  paragraph after the nested list.
- When the two ends would merge at different depths, the fitter falls back to start-only (untested).
- `slice.test.ts` "flat fragment %i: the same ops" is tautological (real parity rests on `single-range-fragment-*`).
- The clipboard text test's first assertion is not nested; stale describe title in `clipboard-nested.test.ts`.
- A node-selected inline atom inside a nested block goes through the fitter (untested).

## View and React

- Node-view tag validation is syntactic only and the error lacks the node type; void elements and `script` are
  accepted as `contentAs`.
- A node-view spec object without `factory` fails late, at render.
- No `.test-d.ts` for `NodeViewSpec` / `ReactNodeViewSpec`.
- `NodeContent placeholder={false}`: a stale `adopters` entry when switching modes (cosmetic); no test for a
  re-render of the view while it adopts.

## Docs

- The changeset is long; `plugin-api.md` lift table wording mentions only the single-range failure case.
- JSDoc line width in `clipboard.ts` / `parse.ts`.

## Block handle

- Core `view.update` writes the DOM selection whenever the DOM selection is still inside the root, even while a
  focusable element outside the root has the focus (`hasEditorFocus` counts the selection). Chromium then gives the
  editor the focus back: each arrow-key move on a focused block handle fires an editor blur/focus pair (the handle
  takes the focus back). Core fix: skip writing the DOM selection when `document.activeElement` is a focusable element
  outside the root.

## Block menu

- A list item with children (a sublist, more blocks) only gets Text, Quote, Duplicate and Delete: the other "Turn into"
  items lift it first and the lifted content is no single textblock. A convert-with-children step (keep the children as
  a sublist of the converted item) would cover lists, toggle and code block.
- Several selected list items (a run of items) get no "Turn into" item: the run-wide turn only handles textblocks.
- A code block holding several lines has no Text item (`setBlockType` refuses the `\n`); it could split at each `\n`
  into paragraphs.
- The handle has `aria-haspopup="menu"` but no `aria-expanded` / `aria-controls` while the menu is open (the menu is
  rendered by another package; block-handle would need a way to learn the open state and the menu id).
- A pointer press outside the menu on a spot that takes no focus gives the editor the focus for a moment (the closing
  menu hands it over before the browser moves it, if it does).
