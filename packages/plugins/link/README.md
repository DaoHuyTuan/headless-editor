# @penline/link

Link mark for penline: safe hrefs, autolink, and a link popover.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/link @penline/core
```

Entry points: `@penline/link`, `@penline/link/react`.

- `link` mark (`data: { href, title?, target? }`), rendered as `<a href rel="noopener noreferrer nofollow">`. Only `http:`, `https:`, `mailto:`, `tel:` and relative URLs are accepted (`safeHref`).
- Commands: `setLink({ href })`, `unsetLink()`, `toggleLink({ href })`, `insertLink({ href }, text?)`; `linkAt(state)` reads the link around the main range.
- Typing at either end of a link does not extend it. A URL typed followed by a space or Enter becomes a link; pasting a URL over a selection links it, and pasting a bare URL inserts it linked.
- `Mod-k` calls the listeners of `editor.storage.link.onEditRequest(listener)`: the React `LinkPopover`, or your own UI.
- A click on a link never navigates while editing; Mod-click opens it in a new tab.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
