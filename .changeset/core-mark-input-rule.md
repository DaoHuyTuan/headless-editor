---
'@penline/core': minor
---

New `markInputRule(markType, markerLength, data?)`: an input rule handler for markdown-style marks (`*text*`, `~~text~~`). It drops both markers, marks the text between them and clears the mark from the stored marks, and does nothing when the block does not allow the mark.
