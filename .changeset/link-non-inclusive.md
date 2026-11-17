---
'@penline/link': patch
---

The link mark is non-inclusive (`inclusive: false`) instead of dropping the link from the stored marks before typing: a link no longer grows after Mod-b at its end, on a plain-text paste at its end, during IME composition there, or at one caret's link end while another caret is inside a link.
