---
'@penline/slash-menu': minor
---

New package: `@penline/slash-menu`, a command menu opened by typing `/` (configurable trigger), with filtering, groups, keyboard navigation (ArrowUp/Down, Enter, Tab, Escape), `defaultSlashItems(editor)` for the commands the editor has, and a React popup (`SlashMenu`) in `@penline/slash-menu/react`. Running an item deletes the `/query` text and applies the item as one undo step: a `command` item (every default item but Image) runs on the same transaction as the deletion, so an item that does not apply dispatches nothing and leaves the `/query` text (no undo or redo entry); an imperative `run` item runs inside `editor.joinHistory`.
