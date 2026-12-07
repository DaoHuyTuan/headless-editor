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
- Paste of several blocks (HTML or text lines) into a summary: the first line joins the summary,
  the other blocks go to the body start (the toggle opens). Single-range only; a multi-range paste is
  the editor's.
- Open and close (the commands, the view's button) are undo steps, like any data change.
- With several carets, Enter, Backspace and Delete apply the toggle rules at the carets where they
  apply and the editor's default split or delete at the others.
- Views: `ToggleView` (disclosure button, `data-penline-toggle`, `data-open`) and `ToggleBodyView`
  (`data-penline-toggle-body`, `hidden` while closed). Register both, or `toggleNodeViews`.
  - `ToggleView` alone: the button works and the model changes, but the body stays visible while
    closed (only `ToggleBodyView` hides it). Hide it yourself with CSS on `data-open` if you need to.
  - `hidden` is a plain attribute: author CSS that sets `display` on the body wins over it. Add
    `[data-penline-toggle-body][hidden] { display: none !important; }` if yours does.
  - No views at all (headless or `renderHTML` only): the toggle is a native `<details>`/`<summary>`.
    A click on the summary places the caret and never opens or closes it (the plugin prevents the
    native toggling, so the DOM never drifts from the model); open and close through the commands.
    The browser shows or hides the body from the `open` attribute.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
