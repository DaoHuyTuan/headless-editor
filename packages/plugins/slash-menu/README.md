# @penline/slash-menu

Slash commands for penline: type `/` to open a command menu.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/slash-menu @penline/core
```

Entry points: `@penline/slash-menu`, `@penline/slash-menu/react`.

```tsx
import { defaultSlashItems, slashMenu } from '@penline/slash-menu'
import { SlashMenu } from '@penline/slash-menu/react'

const plugins = [paragraph, blockquote, ...lists, slashMenu.configure({
  // The default: the built-in items for the commands this editor has.
  items: ({ editor }) => defaultSlashItems(editor),
})] as const

// Next to <EditorContent editor={editor} />:
<SlashMenu editor={editor} />
```

- The menu opens when the trigger (`trigger`, default `/`) is typed at the start of any line or after a space, not in the
  middle of a word nor in a text-only block such as a code block. Only typing it opens the menu: a caret put after an
  existing `/t` (a click, undo / redo) does not, and undo / redo close it. The text typed after it filters the items
  (`filter`, default `filterSlashItems`: title or keyword, case-insensitive). With several carets it follows the main one.
- Items: `{ id, title, description?, keywords?, group?, icon?, command?(range), run?(editor, range) }` (a `command` or a
  `run`), as an array or a function of `{ editor, query }`. Items of one group are shown together.
- Keys: ArrowUp / ArrowDown, Enter or Tab runs the highlighted item, Escape closes the menu and keeps the text.
- Running an item deletes the `/query` text and applies the item as one undo step.
  - `command: (range) => Command` (preferred) runs on the same transaction as the deletion, for example
    `command: () => ({ commands }) => commands.setBlockType('heading', { level: 2 })`. When it returns `false` (or throws,
    or a `filterTransaction` vetoes the result), nothing is dispatched: the text and the menu stay, and there is no
    undo or redo entry. A `command` edits the transaction only, through `props.commands`: never `editor.commands` or
    `editor.dispatch`, which dispatch a separate transaction (`can()` would then really apply it).
  - `run(editor, range)` is for items that act imperatively. It runs after the deletion, inside `editor.joinHistory`, so
    what it dispatches synchronously joins the deletion's undo step. When `run` returns `false`, throws or returns
    nothing, the text comes back (through undo, so a redo deletes it again), but only while the doc is still the one the
    deletion left: an item that changed the doc keeps its changes. Return `true` from an item that works asynchronously.
    A failing `run` item closes the menu (the undo dismisses it), while a failing `command` item leaves it open.
- `defaultSlashItems(editor)` lists Text, Quote, Code block, Toggle, Divider, the three lists, Table, Image and Button, each
  only when the editor has its command (looked up by name: this package depends on no other plugin) and `editor.can()`
  runs it at the caret. Quote and the lists are hidden when the caret is in one already.
- One popup at a time with the mention (`@`) and tag (`#`) plugins: each finds its trigger with the core's `findTrigger`, which
  needs the trigger at a line start or after whitespace and no whitespace in the query, so two different one-character
  triggers never match at the same caret. Pick triggers that differ.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
