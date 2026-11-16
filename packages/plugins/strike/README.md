# @penline/strike

Strikethrough mark for penline. Renders `<s>`.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/strike @penline/core
```

```ts
import { strike } from '@penline/strike'

const editor = new Editor({ plugins: [paragraph, bold, strike] })
editor.commands.toggleStrike()
```

## Commands
- `toggleStrike()`: strike on every selection range when any lacks it, else off. At a caret it toggles the stored mark for the next typed text.
- `setStrike()` / `unsetStrike()`.
- All of them return `false` without a selection. `editor.isActive('strike')` and `editor.can().toggleStrike()` work as for bold.

## Keys and input
- `Mod-Shift-s` and `Mod-Shift-x` toggle strike (`Mod-Shift-x` is Google Docs' key, and avoids a browser's "Save as" on `Ctrl-Shift-s`). The `formatStrikeThrough` input intent (an OS menu) does too.
- Input rule: `~~text~~` becomes struck; typing continues plain after the closing `~~`, and one undo gives back the typed markers. The text between the markers starts and ends with a non-space and holds no `~`; a third `~` before the opening pair does not open one.
- The rule uses a regex lookbehind: Safari 16.4+ (all other current browsers support it).

## HTML
- Parses `<s>`, `<del>`, `<strike>`, and `text-decoration` / `text-decoration-line` containing `line-through` (alone or with `underline`) on any element. Other decorations (`underline`, `none`) are not strike.
- Renders `<s>`. Marks nest in plugin registration order: with `[paragraph, bold, italic, strike]`, all three is `<strong><em><s>…</s></em></strong>`.
- `strike.configure({ HTMLAttributes: { class: 'x' } })` merges attributes into the `<s>`.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
