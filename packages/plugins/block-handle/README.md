# @penline/block-handle

A block handle for penline: a handle beside the block under the pointer (or the caret's), to drag the block elsewhere
or to act on it.

> Pre-release (0.x): the API can still change between minor versions.

```sh
npm install @penline/block-handle @penline/core
```

Entry points: `@penline/block-handle`, `@penline/block-handle/react`.

```tsx
import { blockHandle } from '@penline/block-handle'
import { BlockHandle } from '@penline/block-handle/react'

const plugins = [paragraph, blockquote, ...lists, blockHandle] as const

// Next to <EditorContent editor={editor} />:
<BlockHandle editor={editor} />
```

## Behaviour

- **Which blocks get a handle.** Every element block, top-level or nested (list items, quote children, toggle body
  blocks, blocks in table cells, atoms such as images), except: table cells and rows (isolating nodes, and elements
  whose children are all isolating), a block in a fixed slot of its parent (a toggle's summary and body), and a
  parent's title (a textblock first in a block whose content admits only its type there: a list item's first paragraph).
  Hovering a title shows its parent's handle. The `filter` option replaces this rule.
- **When it shows.** Over the block under the pointer (the editor root, and `hoverMargin` px to its left where the handle
  sits). Without the pointer, the caret's block while the editor has the focus (keyboard users). Typing, pasting and an
  IME composition hide it until the pointer or the caret moves.
- **Dragging** (pointer events, not native drag and drop). Press the handle and move past `dragThreshold` px: the
  block, or the main range's run of sibling blocks when the grabbed block is one of several it covers, follows the
  pointer. A drop indicator shows where it lands, only at valid places: before or after a block at any depth where the
  schema accepts the moved blocks (into a list item after its first paragraph, a quote, a toggle body, a table cell's
  blocks; a list item only among list items). Depth follows the pointer's horizontal position: move right to nest, left
  to come out. The editor's scroll container scrolls near its edges (`autoScroll`). Escape cancels; releasing over no
  valid place does nothing.
- **The move.** `move_node` ops on one transaction: one undo step, the blocks keep their ids, the result is valid or there
  are no ops (normalization is never relied on). A container the move empties is removed with it when it has a handle
  itself and its parent stays valid (the only item dragged out of a nested list, the only block out of a quote); a table
  cell or a toggle body is never emptied, so such a move is refused. The selection follows the blocks when it was inside
  them, otherwise it becomes a caret at the start of the first moved block (a node selection for an atom).
- **Keyboard.** `Mod-Shift-ArrowUp` / `Mod-Shift-ArrowDown` (`keyboard: false` to unbind) move the main range's block(s):
  before the previous sibling (after the next one), else the nearest valid place further at that level, else out of
  the parent (before it, after it), then each ancestor in turn. They never step into a container: a paragraph moved up
  past a quote goes before the quote, not into it.
- **Activation** (a click, or Enter / Space on the focused handle). Calls the `onActivate` listeners (see below);
  without any, selects the block (the text of a textblock or container, a node selection for an atom) and focuses the
  editor. The handle never takes the focus on a press; Escape on the focused handle gives the focus back to the editor.

## Options

| Option | Default | |
|---|---|---|
| `filter` | `null` | `(node, path, editor) => boolean`: which element blocks get a handle (replaces the default rule). |
| `dragThreshold` | `4` | px the pointer moves before a press becomes a drag. |
| `autoScroll` | `true` | `false`, or `{ speed?: number; edge?: number }` (defaults 12 px per frame, 40 px edges). |
| `keyboard` | `true` | binds `Mod-Shift-ArrowUp` / `Mod-Shift-ArrowDown`. |
| `hoverMargin` | `48` | px left of the root where the pointer still hovers a block. |

## Commands

- `moveBlock(from: Path | Path[], to: { parent: Path; index: number })`: moves the block(s) at `from` (contiguous siblings)
  before child `index` of `parent`. False with no ops when invalid (`canMoveBlocks`).
- `moveBlockUp()` / `moveBlockDown()`: the keyboard moves (acts on the main range on purpose).
- `selectBlock(path)`: the default activation.

## Extension point

```ts
// In another plugin (e.g. a block menu):
onMount: (ctx) => ctx.editor.storage.blockHandle.onActivate(({ editor, block, anchor, source }) => {
  // block: { id, path }; anchor: the handle's DOMRect (or null); source: 'pointer' | 'keyboard'
  openMenu(editor, block, anchor)
}),
```

`storage.blockHandle` also has `activate(block, { anchor?, source? })`, `setHover(block | null)`,
`beginPointer(block, pointerEvent, { anchor? })` (what the React handle calls on `pointerdown`), `cancelDrag()` and
`onDragMove(listener)`.

## Helpers

`dropTargets(editor, dragged)` (every valid target, in document order, pure), `canMoveBlocks(editor, doc, from, to)`,
`targetAt(view, x, y, dragged, { targets?, grabOffsetX?, margin? })` (the target nearest a pointer position and its line),
`targetLine(view, target)`, `blockAtCoords(view, x, y)`, `isHandleBlock(editor, doc, path)`,
`handleBlockAt(editor, doc, path)`, `blocksToMove(editor, block)`.

State (`editor.getPluginState('blockHandle')`): `{ hover: { id, path } | null, dragging: { blocks, target } | null,
via: 'pointer' | 'caret' | 'hidden' | null }`, changed by transactions outside history.

## React

`<BlockHandle editor ariaLabel? renderGhost? parts? classNames? />` renders, through portals to `document.body` with
`position: fixed`:

| Part | Element | Data attributes |
|---|---|---|
| `handle` (`classNames.root` too) | `<button>` at the block's left edge and first line (`transform: translateX(-100%)`) | `data-penline-block-handle`, `data-dragging` |
| `icon` | `<span aria-hidden>` inside the handle, default `⋮⋮` | `data-part="icon"` |
| `indicator` | `<div>` line during a drag over a valid target (`left`, `top`, `width`; style its height) | `data-penline-drop-indicator` |
| `ghost` | `<div>` at the pointer during a drag (`pointer-events: none`) | `data-penline-drag-ghost` |

`parts` replaces or hides (`false`) a part; `BlockHandleParts` are the defaults and `useBlockHandleContext()` gives the
API inside the handle. `useBlockHandle(editor)` is the hook behind it (`block`, `dragging`, `coords`, `indicator`,
`pointer`, `activate`, `handleProps`) for a custom UI.

```css
[data-penline-block-handle] { margin-left: -4px; cursor: grab; }
[data-penline-drop-indicator] { height: 2px; margin-top: -1px; background: #3b82f6; }
[data-penline-drag-ghost] { opacity: 0.7; transform: translate(12px, 12px); }
```

## License

MIT
