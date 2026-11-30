# @penline/block-menu plan

Spec: `docs/superpowers/specs/2026-11-30-block-handle-design.md` (§4.3, §4.4, §5). Package `packages/plugins/block-menu`:
`src/index.ts` (headless, core + block-handle only) and `src/react.tsx`. It plugs into `@penline/block-handle`'s
`onActivate` (registered in `onMount`, removed on unmount and in `destroy`); registering sets the handle's `popup`, so
the handle gets `aria-haspopup="menu"`.

## Headless API (`src/index.ts`)

```ts
export interface BlockMenuTarget extends BlockRef { blocks: readonly BlockRef[] } // the activated block + the run it acts on
export interface BlockMenuItem {
  id: string; title: string; icon?: string; group?: string; keywords?: readonly string[]
  command?: (target: BlockMenuTarget) => Command          // preferred: one tr, atomic (editor.chain().command(...))
  run?: (editor: AnyEditor, target: BlockMenuTarget) => boolean | void
}
export type BlockMenuItems = readonly BlockMenuItem[]
  | ((ctx: { editor; block: BlockMenuTarget; defaults: readonly BlockMenuItem[] }) => readonly BlockMenuItem[])
export interface BlockMenuOptions { items: BlockMenuItems; filter: (items, query) => items }
export interface BlockMenuState {
  open: boolean; block: BlockMenuTarget | null; anchor: DOMRect | null; source: 'pointer' | 'keyboard' | null
  query: string; items: readonly BlockMenuItem[]; index: number
}
export interface BlockMenuStorage {
  getState(); subscribe(l)                   // useSyncExternalStore
  open(block: BlockRef, info?: { anchor?, source? }): boolean
  close(options?: { focus?: boolean }): void  // focus: back to the handle (keyboard) or the editor (pointer)
  setQuery(q); move(delta); setIndex(i); select(i?): boolean
}
export const blockMenu                        // name 'blockMenu', no node
export function defaultBlockMenuItems(editor, block: BlockRef): BlockMenuItem[]
export function filterBlockMenuItems(items, query): BlockMenuItem[]
export function runBlockMenuItem(editor, item, target, { dispatch? }): boolean
export function turnIntoCommand(type, data?) / duplicateBlocks / deleteBlocks  // the default commands
```

## Behaviour decisions

- Target: the activated block plus `blocksToMove(editor, block)` (the main range's sibling run when it holds the block).
- Turn into (one tr): the selection is first set to the run's text inside the tr; a single wrapper block (list item,
  list, quote, toggle) is unwrapped by its own command (`toggle<List>`, `toggleBlockquote`, `unwrapToggle`), then the
  target applies: paragraph / heading (`setBlockType`), quote (`wrapIn('blockquote')`, exact even inside a quote),
  lists (`toggle<List>`, or `wrapIn` inside a list item), toggle (`wrapInToggle`), code block (`setCodeBlock`). A list
  to another list type converts it (`toggle<List>`). The original selection is mapped back afterwards. Listed only when
  the command names exist, the block is not that type already, and `editor.can().chain()` says it applies to that block.
- Duplicate: deep copies with fresh ids inserted after the run (valid or not listed); caret at the first copy's start.
- Delete: removes the run; a handle container left empty goes too (an only list item takes its list); a parent that
  would be invalid gets one empty default block instead; caret at the next block's start, else the previous one's end.
- React `<BlockMenu editor />` / `useBlockMenu(editor)`: `role="menu"`, items `role="menuitem"`, focus moves into
  the menu (aria-activedescendant), arrows / Home / End / Enter / Escape, optional search input; closes on outside
  pointerdown, focus leaving the menu, and a doc change removing the block.

## Steps (TDD)

1. Headless: items and defaults (flat and nested, can() per block), duplicate, delete, multi-block, undo, failing item.
2. Storage: open/close/query/move/select, onActivate wiring, close on block removal, destroy.
3. block-handle: `focusHandle(block?)` (focus the handle of a given block), for Escape after a keyboard open.
4. React: opens on activation, keyboard, Escape focus, outside click, positioning flip.
5. Playground + e2e `block-menu.spec.ts`; README, changesets, root README line.
