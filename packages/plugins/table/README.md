# @penline/table

Tables for penline: rows, cells and header cells, with Tab navigation and row/column commands.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/table @penline/core
```

```ts
import { paragraph } from '@penline/paragraph'
import { tablePlugins } from '@penline/table'

const plugins = [paragraph, ...tablePlugins] // table, tableRow, tableCell, tableHeader

editor.commands.insertTable({ rows: 3, cols: 3, withHeaderRow: true })
editor.commands.addRowAfter()
editor.commands.deleteColumn()
```

- Nodes: `table` (`tableRow+`), `tableRow` (`(tableCell | tableHeader)+`), `tableCell` and `tableHeader`
  (`block+`, isolating). Rendered as `<table><tbody><tr><td|th>`; no React view is needed.
- Commands: `insertTable`, `addRowBefore`, `addRowAfter`, `addColumnBefore`, `addColumnAfter`, `deleteRow`,
  `deleteColumn`, `deleteTable`, `toggleHeaderRow`, `goToNextCell`, `goToPreviousCell`. They act at every
  selection range in a table.
- Keys: Tab selects the next cell (in the last cell it adds a row), Shift-Tab the previous one.
- Rows are kept the same width: a short row is padded with empty cells. Merged cells, cell selection and
  column widths are not supported; pasted `colspan`/`rowspan` are ignored (the cells are kept, rows padded),
  and a pasted `<caption>` becomes a paragraph just before the table.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
