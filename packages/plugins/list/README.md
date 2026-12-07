# @penline/list

Lists for penline: bullet, ordered and task lists with nesting.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/list @penline/core
```

Entry points: `@penline/list`, `@penline/list/react`.

```tsx
import { lists } from '@penline/list'
import { taskItemView } from '@penline/list/react'

const editor = useEditor({
  plugins: [paragraph, ...lists], // bulletList, orderedList, taskList, listItem, taskItem
  nodeViews: { taskItem: taskItemView }, // a clickable checkbox; without it the checkbox is read-only
})
```

- Typing `- ` or `* `, `1. ` (the list starts at that number), `[ ] ` or `[x] ` at the start of a paragraph makes a list.
- Enter splits an item (in an empty item it lifts it out), Backspace at the start of an item lifts it, Tab nests it
  into the previous item, Shift-Tab lifts it. `Mod-Shift-8` / `Mod-Shift-7` / `Mod-Shift-9` toggle a bullet, ordered or
  task list.
- Commands: `toggleBulletList`, `toggleOrderedList(start?)`, `toggleTaskList`, `sinkListItem`, `liftListItem`,
  `splitListItem`, `toggleTaskChecked(path?)`. The same edits are exported as transaction functions taking an optional
  range (`toggleList`, `sinkListItem`, …).
- `Mod-Enter` in a task item checks or unchecks it (the keyboard way to the checkbox).
- Adjacent lists of the same type and data join when an edit brings them together (lists that were already
  neighbours, for example in the initial content, stay apart). An ordered list with another `start` stays separate.

Things to know:

- Converting a list to another type (`toggleOrderedList` in a bullet list, …) gives the new list and items fresh
  data, as ProseMirror does: an ordered list's `start` and the task items' `checked` are not carried over.
- Pasted HTML is placed by the core's schema fitter: a list of another type pasted into a list item is nested inside
  that item (it is not converted). Lists written directly inside lists (`<ul><li>a</li><ul>…</ul></ul>`, as Google
  Docs does) are nested into the item before them.
- Without the React view the task checkbox is rendered by `renderHTML` disabled (the core view has no click handling
  for it): toggle with `Mod-Enter` or `toggleTaskChecked`, or register `taskItemView` for a clickable checkbox.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
