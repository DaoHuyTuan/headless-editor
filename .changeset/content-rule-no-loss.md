---
'@penline/core': patch
---

Normalization no longer loses text when a container's children do not match its content.

- A block (or a loose inline run) after the last slot of a container now joins the previous sibling when that is a container taking it at its end: `toggle(summary, p a, p b)` and `toggle(summary, body(p a), p b)` both become `toggle(summary, body(p a, p b))` instead of dropping `b`.
- A textblock is no longer unwrapped where its inline content cannot be wrapped again; a node that fits nowhere keeps its text as a default block in its place or, when none fits there, right after the nearest ancestor taking one. Only a drop that loses something is logged in dev.
- A pasted (or inserted) container whose children do not match its content, such as a foreign `<details>` holding loose paragraphs, is repaired with the same rules instead of making the whole paste a silent no-op.
- A paste whose rich content fits nowhere at the target falls back to the plain-text flavor; when nothing can be inserted, the default `insertFromPaste` / `insertFromDrop` handling now returns false (no ops) instead of true.
