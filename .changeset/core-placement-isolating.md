---
'@penline/core': patch
---

A block inserted last in an isolating container (a block atom as the only child of a table cell, or after the cell's last paragraph) no longer sends the caret out of the cell: the default block of that position is added after it in the cell and gets the caret. Outside isolating containers nothing changes.
