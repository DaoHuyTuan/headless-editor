---
'@penline/mention': minor
'@penline/tag': minor
'@penline/slash-menu': minor
---

The suggestion popups are now built on `defineSuggestion` (`@penline/core`) and `useSuggestionPopup` / `SuggestionPopupParts` (`@penline/react`). Commands, `data-penline-*` attributes, parts, classNames and exports are unchanged. Keys and clicks still run the plugin's commands (`acceptSuggestion`, `insertMention`, `insertTag`, `createTag`, `selectSlashItem`, …), so `extend` overrides of those still apply.

New:

- Only one suggestion popup is open at a time, whatever the plugin order. This also holds for custom triggers that can both match, and for two plugins sharing a trigger: a trigger dismissed in one popup does not open another.
- While a popup is open, the editor root gets `aria-haspopup` and `aria-autocomplete`. Mention and tag set `aria-controls` as soon as the popup opens.
- In all three popups, the highlighted option is scrolled into view, and the popup flips above the trigger near the viewport bottom (`data-placement`).
- Closing a popup (Esc, accepting, a blur) aborts the pending request's signal. `fetchUsers` and `items` themselves get no signal.
- The states gain `extras`. The slash menu state also gains `requestId` and `pending`.

Breaking (0.x):

- `SlashMenuMeta` loses its `'run'` variant. The tr that runs an item now carries `{ type: 'close', run: { item, text } }`, so code checking `tr.meta.slashMenu?.type === 'run'` no longer matches.
- `index` is -1 once results arrive with no item to highlight. Mention and the slash menu kept 0 before.
- `MentionState` is now a type alias (`SuggestionState<User>`) instead of an interface.
- Mention's `fetchUsers` and tag's `items` are called just before the tr that opens the popup (or changes its query) is dispatched, not after it.
- Synchronous results (tag without `items`) come with the opening tr instead of a separate `results` tr.
