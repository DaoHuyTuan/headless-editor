---
'@penline/mention': patch
'@penline/tag': patch
'@penline/slash-menu': patch
---

The suggestion popups are built on `defineSuggestion` (`@penline/core`) and `useSuggestion` / `SuggestionParts` (`@penline/react`); their commands, attributes, parts and exports are unchanged. Improvements: only one suggestion popup is open at a time, whatever the plugin order (also with custom triggers that can both match); the editor root gets `aria-expanded`, `aria-haspopup` and `aria-autocomplete` while a popup is open, and mention and tag set `aria-controls` as soon as the popup opens; the highlighted option is scrolled into view and the popup flips above the trigger near the viewport bottom (`data-placement`) in all three. The states gain `extras` (and, for the slash menu, `requestId` and `pending`); `MentionState` is now `SuggestionState<User>`. The slash menu's `run` meta is now a `close` meta with a `run` field. In all three, `index` is -1 once results arrive with no item to highlight.
