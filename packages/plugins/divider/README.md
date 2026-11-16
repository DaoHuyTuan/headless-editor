# @penline/divider

A horizontal rule for [penline](https://github.com/DaoHuyTuan/headless-editor): a block atom with no data.

```ts
import { divider } from '@penline/divider'

const editor = createEditor({ plugins: [paragraph, divider] })
editor.commands.insertDivider()
```

- Node `divider`: a block atom, rendered as `<hr>` (`HTMLAttributes` option merged in) and parsed from `<hr>`.
- `insertDivider()`: uses the core block placement. The divider goes after the caret's block, or replaces an empty paragraph; the caret lands in the following textblock, which is created when there is none. Works at every range; one undo step.
- Input rule: `---`, `***` or `___` typed into an empty paragraph becomes a divider. One undo reverts the rule and keeps the typed text.
- Like any atom, a click selects it, and Backspace / Delete remove it. No React view is needed; style it with CSS (`hr`), or pass `HTMLAttributes` (e.g. a `class`) as the styling hook: `divider.configure({ HTMLAttributes: { class: 'rule' } })`.
- In a list item the rule is a no-op in the item's first paragraph (it must stay a paragraph; the text stays as typed). In a table cell with only that paragraph the divider alone fills the cell and the caret moves to the next cell.
