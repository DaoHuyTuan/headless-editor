---
'@penline/react': minor
---

`useSuggestionPopup(editor, plugin, { ariaLabel?, groupOf?, onSelect? })` and `SuggestionPopupParts` (`Popup`, `List`, `Group`, `Item`, `Empty`, `Status`) are new, for popups built with `defineSuggestion`. They are named so they do not clash with `@penline/mention/react`'s `useSuggestion`.

- The hook repositions the popup on scroll and resize.
- While the popup is open, the hook sets `aria-haspopup`, `aria-autocomplete`, `aria-controls` and `aria-activedescendant` on the editor root, and restores the root's previous values when it closes.
- The hook scrolls the highlighted option into view.
- Selecting and closing run the plugin's own commands, so `extend` overrides apply.
- The popup flips above the trigger when it would overflow the viewport bottom (`data-placement`).
- `Status` is an always-mounted live region.
