---
'@penline/core': minor
---

One undo step for several commands: `editor.chain()` runs commands (and inline `command(fn)` steps) on one transaction, dispatched once and aborted as a whole when a step fails; `editor.can().chain()` answers without dispatching. `editor.joinHistory(fn)` joins what `fn` dispatches to the undo step on top, and `tr.meta.historyJoin` with `historyStepId(editor)` joins one transaction to a named step while it is still on top. History entries now carry an `id`.
