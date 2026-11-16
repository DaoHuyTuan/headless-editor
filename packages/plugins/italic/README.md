# @penline/italic

Italic mark for penline. Renders `<em>`.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/italic @penline/core
```

```ts
import { italic } from '@penline/italic'

const editor = new Editor({ plugins: [paragraph, bold, italic] })
editor.commands.toggleItalic()
```

## Commands
- `toggleItalic()`: italic on every selection range when any lacks it, else off. At a caret it toggles the stored mark for the next typed text.
- `setItalic()` / `unsetItalic()`.
- All of them return `false` without a selection. `editor.isActive('italic')` and `editor.can().toggleItalic()` work as for bold.

## Keys and input
- `Mod-i` toggles italic. The `formatItalic` input intent (an OS menu) does too.
- Input rules: `*text*` and `_text_` become italic; typing continues plain after the closing marker, and one undo gives back the typed markers.
  - The opening marker must not follow a letter or digit (any script) or its own character, so `2*3*`, `café*x*` and `snake_case_` stay as typed; the text between the markers starts and ends with a non-space.
  - `* ` at a line start is still the list plugin's rule, and typing `**x**` does not italicize.
  - The rules use a regex lookbehind: Safari 16.4+ (all other current browsers support it).

## HTML
- Parses `<em>`, `<i>` and `font-style: italic | oblique` on any element. `font-style: normal` on an `<em>` or `<i>` (as some apps paste) is not italic.
- Renders `<em>`. Marks nest in plugin registration order: with `[paragraph, bold, italic]`, bold and italic text is `<strong><em>…</em></strong>`.
- `italic.configure({ HTMLAttributes: { class: 'x' } })` merges attributes into the `<em>`.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
