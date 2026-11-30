# @penline/block-menu

A block menu for penline: activate a block's handle (`@penline/block-handle`) to turn the block into another type,
duplicate it or delete it.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/block-menu @penline/block-handle @penline/core
```

Entry points: `@penline/block-menu`, `@penline/block-menu/react`.

```tsx
import { blockHandle } from '@penline/block-handle'
import { BlockHandle } from '@penline/block-handle/react'
import { blockMenu } from '@penline/block-menu'
import { BlockMenu } from '@penline/block-menu/react'

// blockHandle before blockMenu.
const plugins = [paragraph, blockquote, ...lists, blockHandle, blockMenu] as const

// Next to <EditorContent editor={editor} />:
<BlockHandle editor={editor} />
<BlockMenu editor={editor} />
```

## Behaviour

- **Opening.** While a view is mounted, the plugin registers on `storage.blockHandle.onActivate`, so the handle gets
  `aria-haspopup="menu"` and a click on it (or Enter / Space on the focused handle, `Alt-F10` focuses it) opens the menu
  for its block, at the handle; activating the handle of the open block closes it again. Without `@penline/block-handle` nothing opens it but `storage.blockMenu.open(block)`.
- **The blocks it acts on.** The activated block, or the main range's run of sibling blocks when it holds the block and
  spans several (`blocksToMove`, the same rule as a drag).
- **Items** are built when the menu opens, and again after each doc change while it is open. The menu closes when a doc
  change removes its block.
- **Running an item.** A `command` item runs on one transaction (`editor.chain().command(...)`): one undo step, and when it
  returns `false`, throws (reported) or is vetoed, nothing changes and the menu stays open. When it applies, the menu
  closes and the editor gets the focus.

### Default items (`defaultBlockMenuItems(editor, block)`)

Each is a `command` item, listed only when the editor has the commands it needs, the block is not that type already, and
`editor.can()` says it applies to that block (never judged on the editor's selection):

- **Turn into** (group `Turn into`): Text, Heading 1–3 (only with a `heading` node: `setBlockType('heading', { level })`),
  Bulleted / Numbered / To-do list, Toggle, Quote, Code block. Inside the transaction the selection is first set to the
  block's text; a wrapper block is unwrapped by its own command (a list item by its list toggle, lifting it out of its
  list; a nested list item's blocks go into the parent item instead, its list split around it; a quote by `toggleBlockquote`; a toggle by `unwrapToggle`), then the type applies (`setBlockType`,
  `wrapIn('blockquote')` — a quote inside a quote nests one —, the list toggles or `wrapIn` inside a list item,
  `wrapInToggle`, `setCodeBlock`). A whole list turned into another list type is converted. A run of several textblocks
  turns together (one list item per block). The selection from before is mapped back.
- **Duplicate** (group `Actions`): deep copies, fresh ids throughout, right after the block(s); the caret goes to the start
  of the first copy. (Adjacent lists of one type are merged by the list plugin.)
- **Delete** (group `Actions`): removes the block(s). A parent left invalid goes too when it has a handle and is not
  isolating (the only item of a list takes the list, the only block of a quote the quote); where the parent needs a
  block (the doc, a table cell, a toggle body) one empty paragraph is left. The caret goes to the start of the next block,
  else the end of the previous one.

## Options

| Option | Default | |
|---|---|---|
| `items` | `({ defaults }) => defaults` | an array of items, or `({ editor, block, defaults }) => items` to add, remove or reorder. |
| `filter` | `filterBlockMenuItems` | `(items, query) => items`: the items matching the search text (title or keyword, case-insensitive). |

An item: `{ id, title, icon?, group?, keywords?, command?(target) => Command, run?(editor, target) }`. `target` is
`{ id, path, blocks }` (the activated block and the blocks the menu acts on); in a `command`, find them in `tr.doc` by id
(`targetPaths(tr.doc, target)`). Items of one group are shown together, groups in first-appearance order.

```ts
blockMenu.configure({
  items: ({ defaults }) => [
    ...defaults.filter((item) => item.id !== 'duplicate'),
    { id: 'log', title: 'Log id', run: (_editor, target) => console.log(target.id) },
  ],
})
```

## Storage

`storage.blockMenu`: `getState()` / `subscribe(listener)` (`{ open, block, anchor, source, query, items, index }`),
`open(block, { anchor?, source? })`, `close({ focus? })` (`focus`: back to the block's handle after a keyboard open —
`blockHandle.focusHandle(block)` —, else the editor), `setQuery(query)`, `move(delta)`, `setIndex(i)`, `select(i?)`.

Helpers: `defaultBlockMenuItems`, `filterBlockMenuItems`, `runBlockMenuItem(editor, item, target, { dispatch? })`
(`dispatch: false` answers without dispatching), `turnIntoCommand(type, data?)`, `duplicateBlocks`, `deleteBlocks`,
`targetPaths`.

## React

`<BlockMenu editor search? searchPlaceholder? renderItem? emptyLabel? ariaLabel? parts? classNames? />` renders, with
`position: fixed` in a portal to `document.body`, below the handle (above it when it would overflow the viewport bottom;
moved left to stay in it), following the block on scroll:

| Part | Element | Attributes |
|---|---|---|
| `popup` (`classNames.root` too) | `<div>` | `data-penline-block-menu`, `data-open`, `data-placement` (`bottom` / `top`) |
| `search` (with `search`) | `<input>` filtering the items | `data-part="search"`, `aria-controls`, `aria-activedescendant` |
| `menu` | `<div role="menu">` | `aria-label` (`Block actions`), `aria-activedescendant` |
| `group` | `<div role="group">` with a label (`classNames.groupLabel`) | `data-part="group-label"` on the label |
| `item` | `<div role="menuitem">`: icon and title | `data-selected`, `data-part="icon"` / `"title"` |
| `empty` | `<div>` when nothing matches | `data-part="empty"` |

Keyboard: the focus moves into the menu when it opens (the search field, else the menu). ArrowDown / ArrowUp (wrapping),
Home / End, a letter (without a search field) jumps to the next item starting with it, Enter runs the highlighted item,
Escape (or Tab) closes it and gives the focus back to the handle when the menu was opened by keyboard, else to the editor.
A pointer press outside the menu closes it (on a spot that takes no focus, the editor gets it), and so does the focus
leaving it. `useBlockMenu(editor, { ariaLabel?, search? })`
is the hook behind it (state, `coords`, `popupProps`, `menuProps`, `searchProps`, `groupProps`, `itemProps`) for a
custom UI; `BlockMenuParts` and `useBlockMenuContext()` are the parts and the API inside them.

```css
[data-penline-block-menu] { min-width: 200px; padding: 4px; background: white; border-radius: 6px; box-shadow: 0 4px 16px #0002; }
[data-penline-block-menu] [role='menuitem'][data-selected] { background: #eef2ff; }
```

## License

MIT
