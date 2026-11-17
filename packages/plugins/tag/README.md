# @penline/tag

Tags for penline: an inline `#label` atom and a suggestion popup.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/tag @penline/core
```

Entry points: `@penline/tag`, `@penline/tag/react`.

```tsx
import { tag } from '@penline/tag'
import { TagSuggestion, TagView } from '@penline/tag/react'

const plugins = [paragraph, tag] as const
const pluginOptions = {
  tag: {
    items: async (query: string) => searchTags(query), // TagItem[]: { id?, label, color? }
    allowCreate: true, // offer "Create #query" when no item is labelled query
    onCreate: (label: string) => saveTag(label),
  },
}
// <EditorContent editor={editor} /> then, once: <TagSuggestion editor={editor} />
```

- Node data: `{ id?: string, label: string, color?: string }`. `color` is a palette name (`TAG_COLORS`: gray,
  red, orange, yellow, green, blue, purple, pink) or a safe CSS color (hex, or `rgb()`/`hsl()` of plain numbers;
  see `isSafeTagColor`). An unsafe color is dropped, the tag kept.
- Typing `#` (option `trigger`) at a line start or after whitespace opens the popup. ArrowUp / ArrowDown move,
  Tab or a click accepts, Esc closes.
- Enter accepts only a highlighted entry of a resolved, non-empty query. The first item is highlighted by
  default; the create entry never is, so `#42⏎` or `issue #⏎` makes a new line unless the user moved to an entry.
- The create entry offers `createLabel(query)` (trailing `.,;:!?)` stripped, NFC-normalized) unless a returned
  item has the same label (trimmed, NFC, lowercased). So `items` should return the exact match when one exists.
  Creating inserts a label-only tag and calls `onCreate(label)` once the tr is committed (never from `can()`, undo
  or redo). `onCreate` must be idempotent.
- HTML: `<span data-penline-tag data-id data-color>#label</span>`, parsed back from the same span. Plain text
  (the `text/plain` clipboard flavor, a code block): `#label`. Always `#`, whatever the `trigger` (an input setting).
- `#` at a line start is not a heading shortcut: no penline plugin has a `# ` input rule.
- With `@penline/mention` (`@`) or a slash menu (`/`): one suggestion popup is open at a time (`defineSuggestion`'s
  arbitration in `@penline/core`), even with a shared trigger, and a trigger dismissed in one does not open another.
- View: `data-penline-tag`, `data-color`, `data-selected`; a CSS color is also set as `--penline-tag-color`.
  Popup: `data-penline-tag-suggestion`, `data-open`, `data-placement`, `data-selected`, `data-create`.

Part of [penline](https://github.com/DaoHuyTuan/headless-editor), a headless rich-text editor. See the [README](https://github.com/DaoHuyTuan/headless-editor#readme) for usage, and [docs/plugin-api.md](https://github.com/DaoHuyTuan/headless-editor/blob/main/docs/plugin-api.md) for the plugin API.

MIT licensed.
