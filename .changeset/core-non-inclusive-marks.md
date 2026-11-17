---
'@penline/core': minor
---

Non-inclusive marks: `MarkSpec.inclusive?: boolean` (default true) and `Registry.isInclusive(type)`. A caret carries a non-inclusive mark only when the characters before and after it both have it with equal data, so typing, plain-text paste, IME composition, Mod-b at a caret, `isActive` and `markInputRule` no longer extend it at its ends. `marksAt(state, registry?)` (internal entry) takes the registry for this rule.
