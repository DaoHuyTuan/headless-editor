---
'@penline/core': minor
---

A paste or drop whose rich content fits nowhere at the target is no longer a silent no-op that reports success. At a single target, the default `insertFromPaste` / `insertFromDrop` handling falls back to the plain-text flavor (so `transformPasted` runs a second time, on the plain-text fragment). When nothing can be inserted, multi-range pastes included, it now returns false with no ops, where it used to return true.
