---
'@penline/core': minor
---

Plugin `normalize` hooks now run only where an edit happened, so registering one no longer makes every keystroke walk the whole doc.

On load (the constructor, `setContent`) a hook is still called for every node entry. After an edit it is called only for the elements whose content (or own data) the transaction changed, their ancestors, and the inline content (texts, inline nodes) of those; a block whose own content did not change is not visited again. Entry paths are mapped through the ops earlier hooks add only when their turn comes. A hook enforcing an invariant that depends on a node's siblings should check it on the parent (see `docs/plugin-api.md`).
