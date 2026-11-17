---
'@penline/code-block': patch
---

`setCodeBlock` (and `can().setCodeBlock()`) is false for a block whose parent does not accept a code block in its place, such as a toggle summary or the paragraph a list item requires first; it used to report success there and change nothing (or, in a list item, leave an empty paragraph before the code block).
