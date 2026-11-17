# Shared suggestion helper (plan)

Branch `feat/core-suggestion`. Followup "Shared suggestion helper" in
`docs/superpowers/nested-content-followups.md`: mention, tag and slash-menu each carry a copy of the popup
state machine. One headless helper in core, one hook and parts in `@penline/react`, three thin plugins.

## Core: `packages/core/src/suggestion.ts` (next to `findTrigger`)

`defineSuggestion(config)` returns a `Suggestion<Item, Extra>`:

- `spec`: spec members to spread into `definePlugin`: `state`, `handleDOMEvents.keydown`, `onBeforeInput`
  (`insertParagraph`), `onUpdate`, `onSelectionUpdate`, `onBlur`, `onMount`, `destroy`, `decorations`.
  A plugin that needs more in a hook wraps it (`onUpdate: (ctx, e) => { mine(); s.spec.onUpdate(ctx, e) }`).
- `commands(ctx)`: `{ move(delta), close(), accept(index?) }` command factories; the plugin names them
  (`moveSuggestion`, `moveSlashSelection`, …). Keys and the React hook run the same commands.
- `refresh(ctx, tr?)` (the plugins' `storage.refresh`), `insertNode(ctx, tr, build, closeMeta?)` (the shared
  "replace the trigger by an inline atom plus a space, at every matching caret" of mention and tag).

Config: `name`, `char(options)`, `allowSpaces?`, `enabled?(ctx)`, `allowedAt?(ctx, match)` (default: the
nearest block takes the plugin's inline node, or for a node-less plugin is not text-only),
`openOn?: 'caret' | 'typing'` (slash: typed trigger only, `insertText` / `insertCompositionText`, not
`insertFrom*`), `items(ctx, query, { signal })` returning an array (applied at once) or a promise (pending,
`requestId` stale guard, aborted when superseded), `isItem?` (filter of results), `extraEntries?(ctx, query,
items)` (tag's create entry, never pre-highlighted), `select(ctx, tr, entry, state)`, `onResults?`,
`enter?: 'always' | 'highlighted'` (tag's policy: Enter accepts only a highlighted entry of a resolved,
non-empty query), `tab?`, `closeOnHistory?` (slash), `decorationClass`.

State `SuggestionState<Item, Extra>`: `open, query, range, items, extras, index (-1: none), requestId,
pending, dismissed` (mapped through doc changes, a gone trigger drops out). Meta under the plugin name:
`open | results | move | close` (a plugin may add fields to its close meta: tag `created`, slash `run`).

`replaceAtTriggers(tr, { char, query, allowSpaces?, allowedAt? }, build)`: the multi-range accept.

Arbitration: suggestions register per editor. One that is closed does not open while another is open
(covers `allowSpaces`); when one closes because its trigger is gone, the others refresh with the same tr, so
the order of plugins does not matter. Keys only go to the open one (unchanged).

`getSuggestion(editor, name)`: `{ accept, move, close }` of a registered suggestion, for views.

## React: `packages/react/src/suggestion.tsx`

`useSuggestion(editor, plugin, { ariaLabel?, groupOf? })` → `{ open, query, pending, items, extras, entries,
groups, index, coords, select, close, listProps, groupProps, groupLabelId, itemProps }`: reposition on
scroll / resize, `aria-expanded` / `aria-haspopup` / `aria-autocomplete` / `aria-controls` /
`aria-activedescendant` on the editor root while open, scroll-into-view of the highlighted option.
`SuggestionParts`: `Popup` (portal, `position: fixed`, flips above the trigger when it would overflow the
viewport bottom, `data-placement`), `List`, `Group`, `Item`, `Empty`, `Status` (always-mounted live region).
`useSuggestionContext()`.

## Plugins

mention, tag, slash-menu keep their exports, state fields (plus `extras`, and for slash `requestId` /
`pending`), commands, `data-penline-*` attributes, parts and classNames. Their React files become wrappers.
Improvements: arbitration; aria-expanded / haspopup / autocomplete on all three; scroll-into-view and the
viewport flip on all three; mention and tag set `aria-controls` while open (slash did already).

## Tests

- `packages/core/test/suggestion-helper.test.ts` (new, RED first): open / query / dismiss / stale async
  results / abort / sync items / extras never pre-highlighted / both Enter policies / Tab / typing-only open /
  close on history / arbitration (two suggestions with `allowSpaces`, both registration orders) /
  `replaceAtTriggers` at several carets / `getSuggestion`.
- `packages/react/test/suggestion.test.tsx` (new): root ARIA attributes, flip, scroll-into-view, status.
- Existing mention / tag / slash-menu unit tests unchanged; plus an arbitration test in tag.
- e2e: mention, tag, slash-menu specs on port 5201.
