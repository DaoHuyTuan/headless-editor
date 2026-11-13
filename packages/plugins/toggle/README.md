# @penline/toggle

Toggle for penline: a collapsible block with a one-line summary and a body of blocks (HTML `<details>`).

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/toggle @penline/core
```

Entry points: `@penline/toggle`, `@penline/toggle/react`.

```tsx
import { togglePlugins } from '@penline/toggle'
import { toggleNodeViews } from '@penline/toggle/react'

const editor = useEditor({ plugins: [paragraph, ...togglePlugins], nodeViews: toggleNodeViews })
editor.commands.wrapInToggle()
```

- Nodes: `toggle` (`toggleSummary toggleBody`, `data: { open }`), `toggleSummary` (inline content),
  `toggleBody` (`block+`). Collapsing hides the body in the view only; the content stays in the document.
- Commands: `wrapInToggle`, `insertToggle`, `unwrapToggle`, `setToggleOpen(open, at?)`, `toggleOpen(at?)`.
- Keys: Enter at the summary end goes to the body (opening a closed toggle); Enter in an empty toggle and
  Backspace at the summary start unwrap it; Backspace at the body start goes back to the summary end.
- Input rule: `>> ` at the start of a paragraph (`> ` is the blockquote's).
- Views: `ToggleView` (disclosure button, `data-penline-toggle`, `data-open`) and `ToggleBodyView`
  (`data-penline-toggle-body`, `hidden` while closed). Register both, or `toggleNodeViews`.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
