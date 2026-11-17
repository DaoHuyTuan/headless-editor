---
'@penline/core': minor
---

`defineSuggestion(config)`: the headless state machine of a suggestion popup (an `@` mention, a `#` tag, a `/` menu), as spec members to spread into `definePlugin` plus command factories, which the plugin registers under the names it gives in `config.commands` (keys and views run them through `ctx.commands`, so `extend` overrides apply). It covers the state (`SuggestionState`: query, range, items, extra entries, highlight, pending async results with a stale-response guard and an abort signal, dismissed triggers mapped through edits), the keys, two Enter policies (`'always'`, `'highlighted'`), opening on a typed trigger only (`openOn: 'typing'`), closing on undo / redo, and per-editor arbitration: only one suggestion popup is open at a time. Also `replaceAtTriggers` (replace the trigger at every caret with the same trigger and query) and `getSuggestion(editor, name)` (run a popup's commands from a view).
