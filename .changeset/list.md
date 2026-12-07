---
'@penline/list': minor
---

New package `@penline/list`: bullet, ordered and task lists on the nested-content core.

- Nodes `bulletList`, `orderedList` (`data: { start }`), `taskList`, `listItem` and `taskItem` (`data: { checked }`); install them all with `lists`.
- Commands `toggleBulletList`, `toggleOrderedList(start?)`, `toggleTaskList` (wrap, lift, or convert the nearest list), `sinkListItem` (Tab; also in an item inside a table cell), `liftListItem` (Shift-Tab, Backspace at an item start), `splitListItem` (Enter; Enter in an empty item lifts it) and `toggleTaskChecked(path?)`. Every command acts at every selection range and is valid or a no-op.
- Input rules `- `, `* `, `1. ` (the list starts at the typed number), `[ ] ` and `[x] `. Shortcuts `Mod-Shift-8` / `7` / `9`; `Mod-Enter` toggles a task item.
- Adjacent lists of the same type and data join when an edit brings them together, in the same undo step (an `appendTransaction` that only looks at the changed levels; lists that were already neighbours stay apart).
- HTML in and out, including common task-list markup (`data-type="taskList"`, GitHub's `contains-task-list`, a leading checkbox) and lists nested directly in lists (Google Docs).
- `@penline/list/react`: `TaskItemView` / `taskItemView`, a clickable checkbox beside the item's content (parts `checkbox`, `content`; hook `useTaskItem`, @experimental).
