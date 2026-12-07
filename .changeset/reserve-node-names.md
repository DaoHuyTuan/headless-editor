---
'@penline/core': minor
---

**Breaking:** the node names `doc`, `text`, `block` and `inline` are reserved. Creating an editor with a node plugin of one of these names now throws, naming the plugin; before, such a node silently changed the schema (`text` and the `block` / `inline` groups in content expressions, `doc` as the root in content checks). A node in a group named `text` (which content expressions could never reach) and a mark named `_` (`marks: '_'` means every mark) throw too. Marks may still use the reserved node names: content expressions do not name marks.
