---
'@penline/core': minor
---

`appendTransaction` gets the plugin context as a fourth argument (`ctx`), so a plugin builds its follow-up tr with `ctx.editor.createTransaction()` (which starts from `newState`) and reads its options. Existing three-argument hooks keep working.

`@penline/core/internal` (no semver guarantee) also exports the helpers plugins were copying: `validAt`, `blockAncestorOfType`, `isOpaque`, `editableTextEntries`, `acceptsAt`, `defaultNodeAt`, `firstTextPath`, the per-range step runner `runStep` (with its `StepResult` type) and `mapSince`. No public export changes.
