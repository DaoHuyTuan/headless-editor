# @penline/block-handle plan

Spec: `docs/superpowers/specs/2026-11-30-block-handle-design.md` (§4.1, §4.2, §4.4, §5). Package
`packages/plugins/block-handle`: `src/index.ts` (headless, core only) and `src/react.tsx`. No core change planned: everything
is built on `@penline/core` and `@penline/core/internal` (`fits`, `childrenAt`, `typeAt`, `isBlock`, `editableTextEntries`,
`isOpaque`, `transformPath`, `ContentMatch`).

## Headless API (`src/index.ts`)

```ts
export interface BlockRef { id: string; path: Path }
export interface DropTarget { parent: Path; index: number }           // before child `index` of `parent`
export interface DragState { blocks: BlockRef[]; target: DropTarget | null }
export interface BlockHandleState {
  hover: BlockRef | null                  // the block the handle is shown for
  dragging: DragState | null
  via: 'pointer' | 'caret' | 'hidden' | null  // why `hover` is what it is
}
export interface ActivateEvent { editor: AnyEditor; block: BlockRef; anchor: DOMRect | null; source: 'pointer' | 'keyboard' }
export type ActivateListener = (e: ActivateEvent) => void
export type BlockFilter = (node: DeepReadonly<ElementNode>, path: Path, editor: AnyEditor) => boolean
export interface BlockHandleOptions {
  filter: BlockFilter | null              // default null: `isHandleBlock`
  dragThreshold: number                   // px, default 4
  autoScroll: boolean | { speed?: number; edge?: number }  // default true (speed 12 px/frame, edge 40 px)
  keyboard: boolean                       // Mod-Shift-ArrowUp/Down, default true
  hoverMargin: number                     // px left of the root still hovering a block, default 48
}
export interface BlockHandleStorage {
  onActivate(listener: ActivateListener): () => void
  activate(block: BlockRef, info?: { anchor?: DOMRect | null; source?: 'pointer' | 'keyboard' }): void
  setHover(block: BlockRef | null): void
  beginPointer(block: BlockRef, e: { clientX: number; clientY: number; pointerId?: number; target?: EventTarget | null },
               info?: { anchor?: () => DOMRect | null }): void
  cancelDrag(): void
  onDragMove(listener: (p: { x: number; y: number }) => void): () => void
}

export const blockHandle: Plugin           // name 'blockHandle', no node
// commands
moveBlock(from: Path | Path[], to: DropTarget): Command
moveBlockUp(): Command
moveBlockDown(): Command
selectBlock(path: Path): Command

export function isHandleBlock(editor: AnyEditor, doc: DeepReadonly<Doc>, path: Path): boolean   // default filter rule
export function handleBlockAt(editor: AnyEditor, doc: DeepReadonly<Doc>, path: Path): BlockRef | null
export function blocksToMove(editor: AnyEditor, block: BlockRef): Path[]
export function canMoveBlocks(editor: AnyEditor, doc: DeepReadonly<Doc>, from: Path[], to: DropTarget): boolean
export function dropTargets(editor: AnyEditor, dragged: Path[]): DropTarget[]
export function targetAt(view: EditorView, x: number, y: number, dragged: Path[],
                         opts?: { targets?: DropTarget[]; grabOffsetX?: number }): { target: DropTarget; line: IndicatorLine } | null
export function targetLine(view: EditorView, target: DropTarget): IndicatorLine | null
export interface IndicatorLine { left: number; top: number; width: number }
export function blockAtCoords(view: EditorView, x: number, y: number): BlockRef | null
```

## Rules (builder's calls, documented in the README)
- Handle blocks (default filter): element blocks, except isolating nodes (cells), rows (all children isolating), a child in a
  fixed slot of its parent (its type is the only one the content admits there and it cannot repeat: toggle summary/body), and
  a parent's title (a textblock at index 0 where the parent admits only that type: a list item's first paragraph). Children
  of opaque nodes have none. Hovering a title shows its parent's handle.
- Targets: `(parent, index)` of the doc or a container, adjacent to a handle block (or right after a title); valid when the
  parent's content fits with the moved nodes, the source parent stays valid, the target is not inside a moved node, and it
  is not a no-op. A source container the move empties is removed in the same tr when it is itself a handle block and its
  parent stays valid (dragging the only item out of a nested list or quote); otherwise the move is refused.
- Multi-block: `from` must be contiguous siblings. A drag started on a block inside the main range's sibling run moves that
  run; otherwise the grabbed block only.
- Keyboard moves (main range on purpose): Up = before the previous sibling when valid, else the next earlier valid slot at
  this level, else out of the parent (before it, then its ancestors); never steps into containers. Down mirrors it.
- Selection after a move: mapped when it was inside the moved blocks; else a caret at the start of the first moved block (node
  selection for an opaque one).
- Default activation (no listener): `selectBlock`: text range over a non-opaque block's editable text, node selection for an
  opaque one.
- Geometry: lines at the boundary between blocks (midpoint of the gap); nearest line by y, then among lines within 10 px of
  it the one whose left edge is closest to the grabbed block's left as moved by the pointer (depth by x).
- Hover: document `pointermove` over the root's rect (plus `hoverMargin` to the left); hidden by typing (input / paste trs)
  and on `compositionstart`; a selection-only change shows the caret's block; blur hides a caret handle.

## React (`src/react.tsx`)
- `useBlockHandle(editor, { ariaLabel? })` → `{ block, dragging, coords, indicator, ghost, handleProps }`.
- `BlockHandleParts` (`Handle`, `Icon`, `Indicator`, `Ghost`), `<BlockHandle editor parts classNames ariaLabel renderGhost />`
  through a portal to `document.body`. Attributes: `data-penline-block-handle` (+ `data-dragging`),
  `data-penline-drop-indicator`, `data-penline-drag-ghost`, `data-part="icon"`.

## Tests
- `test/block-handle.test.ts` (headless): handle-block rule; `dropTargets` flat / list (into a list item, out of a nested
  list) / quote / toggle body / table cell (only into cells' block content) / invalid targets; `moveBlock` ops are
  `move_node` (+ `remove_node` of an emptied container), ids kept, one undo step restoring doc and selection, invalid →
  false with no ops, multi-block, chain; `moveBlockUp/Down` flat, nested, at edges; listeners and default select;
  hover state transitions; `targetAt` with mocked rects; drag controller (threshold, Escape, drop).
- `test/react.test.tsx`: handle shows for hovered and caret blocks, activation fires listeners (Enter/click), default select,
  no focus stealing (mousedown prevented), indicator during a drag, parts/classNames.
- `apps/playground/e2e/block-handle.spec.ts` (Chromium + WebKit): hover, drag below, into/out of a list item, inside a cell,
  Escape cancels, undo, keyboard move.
