/**
 * `@penline/core/internal`: the engine and view internals behind the public API.
 *
 * **No semver guarantee.** Anything here can change or go in any release, minor and patch included.
 * It is for advanced integrations that need the machinery itself (collaboration on raw ops, a
 * custom view, tooling); everyday plugins and apps only need `@penline/core`. If you rely on
 * something here, open an issue: it may belong in the public API.
 */

// Ops: apply, invert and transform raw operations.
export { applyOp } from './ops/apply'
export { invertOp } from './ops/invert'
export { transformPath, transformSelectionStrict } from './ops/transform'

// Loading and normalization.
export { coerceDoc } from './load'
export { normalize } from './normalize'
export type { OptionsLookup } from './content/text'

// Plugin machinery.
export { DEFAULT_PRIORITY, Registry } from './plugin/registry'
export type { RegisteredMark, RegisteredNode, ValidateResult } from './plugin/registry'
// The compiled content automaton (`registry.contentMatch(type)`).
export type { ContentEdge, ContentMatch } from './schema/content-match'
// Schema checks: whether nodes fit a content expression, one child at a content state, whether
// content (one level, or a whole subtree) is valid; and the structural predicates they build on.
export { fits, matchChild, repeatedTypes, validAt, validContent, validNode } from './schema/validate'
export { blockAncestorOfType, blockAt, childrenAt, isBlock, isContainer, typeAt } from './schema/predicates'
// Editable content: opaque elements (atoms, unknown types) and the editable texts of a subtree or range.
export { editableTextEntries, isOpaque } from './model/editable'
export type { NodeTypes } from './model/editable'
// Block placement: whether a parent takes nodes at an index, the node the code creates at a
// position, the first text of a node.
export { acceptsAt, defaultNodeAt, firstTextPath } from './transaction/placement'
// The per-range step runner behind the multi-range editing methods (see CLAUDE.md), for plugin
// commands that follow the same pattern; `mapSince` maps a range through the ops added since an index.
export { runStep } from './transaction/text'
export type { StepResult } from './transaction/text'
export { mapSince } from './transaction/ranges'
// Structural checks (what `tr.wrap` / `lift` / `setBlockType` / `join` would do), for list and table plugins.
export { blockRange, canJoin, canLift, canSetBlockType, canWrap, liftTarget } from './transaction/structure'
export type { BlockRange } from './transaction/structure'
export { corePlugin } from './core-plugin'
export { historyPlugin } from './history'

// Comparisons and marks.
export { deepEqualJson, sameMarkSet } from './model/node'
export { isMarkActive, marksAt } from './transaction/marks'
export type { MarkTypes } from './transaction/marks'
export type { MarkStateView } from './transaction/marks'

// Keys.
export { eventToKeyName, normalizeKeyName } from './keymap'

// Clipboard and HTML serialization (the editor's `getHTML()` and its clipboard handling use these).
export {
  FRAGMENT_MIME,
  parseFromClipboard,
  parseSliceFromClipboard,
  serializeForClipboard,
  transformPastedSlice,
} from './content/clipboard'
export type { PastedSlice } from './content/clipboard'
export { getFragment } from './transaction/fragment'
export { serializeHTML } from './html/serialize'

// The DOM view (`editor.mount()` creates it).
export { Renderer } from './view/renderer'
export { domToModel, modelToDom, readDomSelection, writeDomSelection } from './view/dom-selection'
export { EditorView } from './view/view'
export type { CompositionTarget, InputRecord, ViewModule } from './view/view'
export { isIgnoredTarget } from './view/ignore'
