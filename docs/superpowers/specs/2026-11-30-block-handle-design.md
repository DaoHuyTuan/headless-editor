Renamed: @penline/block-handle → @penline/dnd on 2026-11-30

# Drag and drop and block menu — design

Status: approved in conversation 2026-11-30 (the owner chose the split and asked to build). Calls marked
"(author's call)" were made by the author and can be corrected.

## 1. Intent

Notion- and ClickUp-style editors show a handle at the start of each block: you can grab it to move the
block, and click it to act on the block (turn it into another type, duplicate, delete…). penline has the
core pieces (nested content, `chain()`, placement, slices) but no such UI. The owner wants it as plugins,
customizable like the other plugins, and split so that the handle and dragging are one plugin and what a
click does is up to other plugins.

## 2. The split (decided)

| Package | Does | Does not |
|---|---|---|
| `@penline/dnd` | Shows a handle beside the block under the pointer or the caret; drag and drop of blocks; keyboard move up/down; an extension point fired when the handle is activated (click / Enter / Space on the focused handle), with the block it belongs to | Any menu |
| `@penline/block-menu` (optional) | Plugs into that extension point and shows a Notion-like menu: "Turn into…" (the slash-menu items that are `turn into` capable), Duplicate, Delete; items customizable (add, remove, reorder) | Dragging |

Anyone can write their own plugin on the same extension point instead of block-menu (e.g. open an app
panel). Both packages follow the existing customization levels (`parts`, `classNames`, React hooks,
options), like mention, link and slash-menu.

## 3. Goals, non-goals, anti-goals

Goals
- The handle appears for every block, top-level and nested (list items, quote children, toggle body
  blocks, cell blocks), aligned with the block's first line; it follows the pointer (hover) and the caret
  (keyboard users), hides while typing and during IME composition.
- Drag and drop moves one block, or every selected block when the drag starts on a block inside a range
  selection that spans several blocks. A drop indicator (a line) shows where it lands. Drops go before or
  after a block at any depth where the schema accepts the moved nodes (inside lists, quotes, toggle
  bodies, table cells), and nowhere else (no indicator where it would be invalid). Auto-scroll near the
  viewport edges. Escape cancels a drag.
- The move is one invertible change (move_node ops) and one undo step; the moved block keeps its id;
  the selection follows the moved block. Valid result or no ops.
- Keyboard: `Mod-Shift-ArrowUp` / `Mod-Shift-ArrowDown` move the block(s) at the selection up or down
  among valid positions (author's call; same as Notion's `Mod-Shift-↑/↓`).
- Headless core of each package works without React (state, commands, drop-target computation); React
  parts render the handle and menu.
- block-menu: "Turn into" reuses slash-menu's item definitions where possible (no hard dependency on
  slash-menu: it references commands by name with `can()` guards, as `defaultSlashItems` does);
  Duplicate inserts a deep copy with fresh ids right after; Delete removes the block(s).

Non-goals (this version)
- Drag between two editors, or from/to outside the editor (files, other apps).
- Dragging inline content or table rows/columns (cell selection is a non-goal of the table plugin).
- A "+" button to insert a new block (Notion's plus): can be a later item on the same extension point.
- Touch long-press dragging on mobile (pointer events make it possible later; not tested now).
- Firefox in the automated suite (not in the e2e suite).

Anti-goals
- Breaking typing, selection, IME or the existing drop of files/clipboard content.
- A handle that steals focus or keystrokes from the editor while typing.
- Invalid documents after a drop, or a drop that silently loses content.
- Native HTML5 drag-and-drop for block moves (author's call): the view already prevents `dragstart`
  inside the root, `dataTransfer` behaves differently in WebKit, and pointer events give full control of
  the indicator, auto-scroll and Escape. The handle lives outside `contentDOM` in an ignored region
  (`IGNORE_ATTR`), so its events never reach the editing pipeline.

## 4. Design

### 4.1 `@penline/dnd` (headless part, `src/index.ts`)
- A behaviour plugin (no node). Plugin state: `{ hover: BlockRef | null, dragging: DragState | null }`
  where `BlockRef = { id, path }` (author's call: id + path; the id survives edits).
- Commands (multi-range rules apply where relevant):
  - `moveBlock(from: Path | Path[], to: DropTarget)`: moves the given sibling blocks to a target
    `{ parent: Path, index: number }` (before child `index` of `parent`), validated with core `fits` /
    `acceptsAt`; one tr; returns false with no ops when invalid.
  - `moveBlockUp()` / `moveBlockDown()`: the selection's top-level-most blocks at their depth, to the
    previous/next valid position (stepping into/out of containers as Notion does is the builder's call;
    must be valid and documented).
- `dropTargets(state, draggedPaths)`: the valid targets (pure function, testable without a DOM), and
  `targetAt(view, x, y, draggedPaths)`: the nearest valid target to a pointer position (uses block DOM
  rects; before/after by vertical half; depth by horizontal position so a drop can go into a nested list
  or out of it).
- Extension point (author's call): the plugin's storage exposes `onActivate(listener)` → unsubscribe;
  listeners get `{ editor, block: BlockRef, anchor: DOMRect | null, source: 'pointer' | 'keyboard' }`.
  When no listener is registered, activating the handle selects the block (node or text range,
  builder's call) so it's still useful alone. Other plugins (block-menu) register in their `onMount`.
- Options: `selector?` / `filter?(node, path)` to choose which blocks get a handle (default: every
  non-atom-inline block; table rows/cells excluded, their child blocks included), `dragThreshold` (px),
  `autoScroll` (on/off, speed), `keyboard` (on/off).

### 4.2 `@penline/dnd/react`
- `<DragHandle editor />`: renders the handle (button, `aria-label`, focusable, `data-penline-drag-handle`)
  positioned next to the hovered/caret block, plus the drop indicator during a drag (`data-penline-drop-indicator`),
  through a portal like the link popover. `parts` / `classNames` for handle, icon, indicator, ghost.
- `useDragHandle(editor)`: the hook behind it (state, handle props, indicator geometry) for custom UIs.

### 4.3 `@penline/block-menu` (+ `/react`)
- Behaviour plugin; registers on dnd's `onActivate` and opens a menu for that block.
- Items: `{ id, title, icon?, group?, keywords?, run(editor, block) | command(block) }` (the same shape
  idea as slash items; `command` runs on one tr via the core API so a failing item changes nothing).
  `defaultBlockMenuItems(editor)`: "Turn into" group (paragraph, headings if present, quote, lists, toggle,
  code block — each only when the editor has the command and `can()` says it applies to that block),
  Duplicate, Delete. Option `items` (array or function of the defaults) to add/remove/reorder.
- React `<BlockMenu editor />` (and a hook), keyboard navigable (arrows, Enter, Escape returns focus to the
  editor), positioned at the handle's anchor; reuse `useSuggestionPopup`-style a11y patterns where they fit.

### 4.4 Interplay
- Hiding: the handle hides while the user types (until the pointer moves) and during composition.
- Selection: a drag that starts on a block inside a multi-block range moves all of those blocks (same
  parent run only; otherwise only the grabbed one — builder's call, documented).
- History: a move is one undo step; undo restores positions and selection.
- Other plugins: toggle bodies, list nesting and table cells accept drops when the schema allows;
  normalization is never relied upon to repair a drop.

## 5. Testing
- Unit (headless): `dropTargets` / `moveBlock` across flat docs, lists (into/out of nesting), quotes, toggle
  bodies, table cells (only into a cell's block content), invalid targets refused with no ops, undo,
  ids kept, multi-block moves, keyboard up/down at edges.
- React tests: handle appears for hovered and caret blocks, activation fires listeners, default select
  behaviour without listeners, no focus stealing.
- e2e (Chromium + WebKit): hover shows the handle; drag a paragraph below another; drag into a list item
  and out; drag inside a table cell; Escape cancels; undo after a drop; keyboard move; block-menu: open
  from the handle, turn into quote/list, duplicate, delete, Escape returns focus.

## 6. Left to the builder
- Exact geometry rules for depth-by-x during a drag; ghost rendering; auto-scroll curve.
- How keyboard moves step into/out of containers (document it).
- File layout inside the packages; how the indicator is drawn (absolute element vs widget decoration).

## 7. Implementation notes (dnd, as built)
- No `selector` option: `filter(node, path, editor)` covers it.
- `dropTargets(editor, draggedPaths)` takes the editor (its registry and options), not the state; `targetAt` also takes
  a measured `index` (`measureTargets`) so a drag does a binary search per pointer move.
- The hover / drag state lives in the plugin storage (`getState` / `subscribe`), not in the editor state, so hovering
  dispatches no transaction; it also carries `via` and `popup`.
- `Mod-Shift-↑/↓` override macOS select-to-document-start/end when a move applies (the shortcut is consumed only then).
- Keyboard access: `Alt-F10` (`focusKey`) focuses the caret block's handle, rendered right after the editor root;
  ArrowUp / ArrowDown on it move the block (announced in a live region); keyboard moves never leave a table cell.
