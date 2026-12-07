# @penline/link

Link mark for penline: safe hrefs, autolink, and a link popover.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/link @penline/core
```

Entry points: `@penline/link`, `@penline/link/react`.

- `link` mark (`data: { href, title?, target? }`), rendered as `<a href rel="noopener noreferrer nofollow">`. Only `http:`, `https:`, `mailto:`, `tel:` and relative URLs are accepted (`safeHref`).
- Commands: `setLink({ href })`, `unsetLink()`, `toggleLink({ href })`, `insertLink({ href }, text?)`; `linkAt(state)` reads the link around the main range.
- The mark is non-inclusive: typing, pasting or composing at either end of a link does not extend it. `isActive('link')` is false at a link's ends (non-inclusive); use `linkAt` for UI state.
- Autolink: a URL (`http(s)://`, `www.` (linked as `https://`), `mailto:`) at the start of a block or after whitespace, `(`, a quote, `*`, `_` or `~` becomes a link when followed by a space (its own undo step: the first undo removes only the link) or by Enter / Shift-Enter (part of the split's undo step). Trailing punctuation and unbalanced closing brackets stay out of the link. Bare emails (`me@example.com`) are not autolinked.
- Pasting a URL over a selection links it; pasting a bare URL inserts it linked.
- `Mod-k` calls the listeners of `editor.storage.link.onEditRequest(listener)`: the React `LinkPopover`, or your own UI. Keyboard flow with the popover: `Mod-k` opens the URL input (filled with the link's href in a link), Enter applies (an empty value removes the link), Escape closes and returns to the editor; Escape in the editor hides the preview.
- A click on a link never navigates while editing; Mod-click opens it in a new tab.
- Rendered links carry `data-penline-link`. A `_blank` target always gets `noopener` in `rel`; `title` / `target` are set only when the link has them, so an `HTMLAttributes` default (e.g. `target: '_blank'`) applies to the others.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
