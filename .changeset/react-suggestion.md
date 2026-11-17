---
'@penline/react': minor
---

`useSuggestion(editor, plugin, { ariaLabel?, groupOf? })` and `SuggestionParts` (`Popup`, `List`, `Group`, `Item`, `Empty`, `Status`) for popups built with `defineSuggestion`. The hook repositions on scroll and resize, sets `aria-expanded`, `aria-haspopup`, `aria-autocomplete`, `aria-controls` and `aria-activedescendant` on the editor root while open, and scrolls the highlighted option into view. The popup flips above the trigger when it would overflow the viewport bottom (`data-placement`). `Status` is an always-mounted live region.
