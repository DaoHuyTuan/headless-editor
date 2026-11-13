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
- Adjacent lists of the same type and data join.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
