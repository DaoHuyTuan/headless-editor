---
'@penline/core': minor
---

One undo step for several commands: `editor.chain()` runs commands (and inline `command(fn)` steps) on one transaction, dispatched once and aborted as a whole when a step fails; `editor.can().chain()` answers without dispatching. `editor.joinHistory(fn)` joins what `fn` dispatches to the undo step on top, and `tr.meta.historyJoin` with `historyStepId(editor)` joins one transaction to a named step while it is still on top. History entries now carry an `id`.

Commands now also get `props.commands`: every command, run on the same transaction without dispatching, for composing commands. `undo`/`redo` return false on a transaction that already has ops. The command names `chain`, `command` and `run` are reserved: declaring one throws.
