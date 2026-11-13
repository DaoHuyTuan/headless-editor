/**
 * Tables (`@penline/table`): four node plugins, `table`, `tableRow`, `tableCell` and `tableHeader`
 * (`tablePlugins` lists them in order). No React view: `renderHTML` is the view, so the DOM is a valid
 * table (`table > tbody > tr > td|th > p`). `options.HTMLAttributes` of each plugin is merged into its
 * element (`<table>`, `<tr>`, `<td>`, `<th>`).
 *
 * No merged cells, no cell selection and no column widths: a column is the cells at one index of
 * every row, and the `table` plugin's normalize hook keeps every row as long as the longest one.
 */
import {
  createId,
  definePlugin,
  getNode,
  isElement,
  isText,
  mergeAttrs,
  type Command,
  type DeepReadonly,
  type Doc,
  type ElementNode,
  type HTMLAttributes,
  type Node,
  type Path,
  type Point,
  type Registry,
  type SelectionRange,
  type Transaction,
} from '@penline/core'
import { childrenAt, typeAt, validContent } from '@penline/core/internal'

export interface TableOptions {
  /** Extra attributes merged into the element (`<table>`, `<tr>`, `<td>` or `<th>`). */
  HTMLAttributes: HTMLAttributes
}

export interface InsertTableOptions {
  /** Number of rows (an integer, at least 1). Default 3. */
  rows?: number
  /** Number of columns (an integer, at least 1). Default 3. */
  cols?: number
  /** Whether the first row is made of `tableHeader` cells. Default false. */
  withHeaderRow?: boolean
}

const TABLE = 'table'
const ROW = 'tableRow'
const CELL = 'tableCell'
const HEADER = 'tableHeader'

type ReadDoc = DeepReadonly<Doc>
type ReadElement = DeepReadonly<ElementNode>

const isCellType = (type: string): boolean => type === CELL || type === HEADER
const childrenOf = (node: DeepReadonly<Node>): readonly DeepReadonly<Node>[] =>
  isElement(node) ? (node.children ?? []) : []
const elementsOf = (node: DeepReadonly<Node>): ReadElement[] => childrenOf(node).filter(isElement) as ReadElement[]

/** Where a point sits in its innermost table. */
interface CellAt {
  table: Path
  /** The row's index in the table. */
  row: number
  /** The cell's index in its row (its column). */
  col: number
}

/** The innermost table cell (`tableCell` or `tableHeader` in a row of a table) holding `path`, or null. */
function cellAt(doc: ReadDoc, path: Path): CellAt | null {
  const types: string[] = []
  let kids: readonly DeepReadonly<Node>[] = doc.children
  for (const i of path) {
    const next = kids[i]
    if (!next || !isElement(next)) break
    types.push(next.type)
    kids = next.children ?? []
  }
  for (let d = types.length - 1; d >= 2; d--) {
    if (isCellType(types[d]!) && types[d - 1] === ROW && types[d - 2] === TABLE)
      return { table: path.slice(0, d - 1), row: path[d - 1]!, col: path[d]! }
  }
  return null
}

const cellPath = (at: CellAt, row = at.row, col = at.col): Path => [...at.table, row, col]
const caretRange = (point: Point): SelectionRange => ({ anchor: point, focus: point })

/** The cell of `range`: both ends in one table's cells (the focus decides the cell), else null. */
function cellOfRange(doc: ReadDoc, range: SelectionRange): CellAt | null {
  if (range.node) return null
  const focus = cellAt(doc, range.focus.path)
  const anchor = cellAt(doc, range.anchor.path)
  if (!focus || !anchor || focus.table.join() !== anchor.table.join()) return null
  return focus
}

/** The first text point below `path` (editable texts only: opaque elements are skipped), or null. */
function firstPoint(doc: ReadDoc, registry: Registry, path: Path): Point | null {
  const node = getNode(doc, path)
  if (isText(node)) return { path, offset: 0 }
  if (!isElement(node) || isOpaque(node, registry)) return null
  const kids = node.children ?? []
  for (let i = 0; i < kids.length; i++) {
    const p = firstPoint(doc, registry, [...path, i])
    if (p) return p
  }
  return null
}

/** The last text point below `path`, at the end of its text, or null. */
function lastPoint(doc: ReadDoc, registry: Registry, path: Path): Point | null {
  const node = getNode(doc, path)
  if (isText(node)) return { path, offset: node.text.length }
  if (!isElement(node) || isOpaque(node, registry)) return null
  const kids = node.children ?? []
  for (let i = kids.length - 1; i >= 0; i--) {
    const p = lastPoint(doc, registry, [...path, i])
    if (p) return p
  }
  return null
}

function isOpaque(node: ReadElement, registry: Registry): boolean {
  const spec = registry.node(node.type)
  return !spec || !!spec.atom
}

/** A range over the whole content of the cell at `path` (a caret in an empty cell), or null. */
function cellContent(doc: ReadDoc, registry: Registry, path: Path): SelectionRange | null {
  const start = firstPoint(doc, registry, path)
  const end = lastPoint(doc, registry, path)
  return start && end ? { anchor: start, focus: end } : null
}

/** A caret at the start of the cell at `path`, or null. */
function cellStart(doc: ReadDoc, registry: Registry, path: Path): SelectionRange | null {
  const start = firstPoint(doc, registry, path)
  return start && caretRange(start)
}

/** A new empty cell of `type` (filled by the schema: a cell holding an empty paragraph). */
function emptyCell(registry: Registry, type: string): ElementNode {
  const cell = registry.createAndFill(type)
  if (!cell) throw new Error(`@penline/table: cannot create an empty "${type}"`)
  return cell
}

function newRow(registry: Registry, types: readonly string[]): ElementNode {
  return { id: createId(), type: ROW, data: {}, children: types.map((t) => emptyCell(registry, t)) }
}

const rowsOf = (doc: ReadDoc, table: Path): ReadElement[] => elementsOf(getNode(doc, table))
const isHeaderRow = (row: ReadElement): boolean => {
  const cells = elementsOf(row)
  return cells.length > 0 && cells.every((c) => c.type === HEADER)
}
const widthOf = (rows: readonly ReadElement[]): number => Math.max(0, ...rows.map((r) => elementsOf(r).length))

/**
 * The cell types of a row added next to `ref`: a header where `ref` has one and is not a header row
 * itself (a header column), else a plain cell; as wide as the table.
 */
function rowTypesLike(ref: ReadElement, width: number): string[] {
  const cells = elementsOf(ref)
  const header = isHeaderRow(ref)
  return Array.from({ length: width }, (_, i) => (!header && cells[i]?.type === HEADER ? HEADER : CELL))
}

/**
 * Runs `step` at every range in a table, in `forEachRange` (one final selection), and leaves the
 * other ranges where they are. False, with no ops, when no range is in a table or no step changed
 * anything.
 */
function eachCell(
  tr: Transaction,
  step: (at: CellAt, range: SelectionRange, t: Transaction) => SelectionRange | null | void,
): boolean {
  const sel = tr.selection
  if (!sel || !sel.ranges.some((r) => cellOfRange(tr.doc, r))) return false
  const before = tr.ops.length
  tr.forEachRange((range, t) => {
    const at = cellOfRange(t.doc, range)
    if (at) return step(at, range, t)
  })
  return tr.rejected === null && tr.ops.length > before
}

/** Inserts a row of `types` at `index` of the table at `table`. */
function insertRow(tr: Transaction, table: Path, index: number, types: readonly string[]): void {
  tr.insertNode([...table, index], newRow(tr.registry, types))
}

function addRow(tr: Transaction, after: boolean): boolean {
  const done = new Set<string>()
  return eachCell(tr, (at, _range, t) => {
    const rows = rowsOf(t.doc, at.table)
    const ref = rows[at.row]!
    if (done.has(ref.id)) return
    done.add(ref.id)
    insertRow(t, at.table, at.row + (after ? 1 : 0), rowTypesLike(ref, widthOf(rows)))
  })
}

function addColumn(tr: Transaction, after: boolean): boolean {
  const done = new Set<string>()
  return eachCell(tr, (at, _range, t) => {
    const rows = rowsOf(t.doc, at.table)
    // A column's identity: its cell in the first row (paths shift as other columns come and go).
    const head = elementsOf(rows[0]!)[at.col]
    const key = `${(getNode(t.doc, at.table) as ReadElement).id}:${head?.id ?? at.col}`
    if (done.has(key)) return
    done.add(key)
    const index = at.col + (after ? 1 : 0)
    rows.forEach((row, r) => {
      const cells = elementsOf(row)
      if (cells.length < at.col) return // a short row (normalization pads it)
      const ref = cells[Math.min(at.col, cells.length - 1)]
      t.insertNode([...at.table, r, Math.min(index, cells.length)], emptyCell(t.registry, ref?.type ?? CELL))
    })
  })
}

/**
 * Removes the table at `path`. A parent that would be left invalid (an empty cell, an empty doc)
 * gets the default block instead; when even that does not fit, nothing is done (null). Returns a
 * caret: the start of what now follows, else the end of what precedes.
 */
function removeTable(tr: Transaction, path: Path): SelectionRange | null {
  const { registry } = tr
  const parent = path.slice(0, -1)
  const index = path[path.length - 1]!
  const owner = typeAt(tr.doc, parent)
  const rest = childrenAt(tr.doc, parent).filter((_, i) => i !== index)
  let filler: ElementNode | null = null
  if (!validContent(registry, owner, rest)) {
    filler = registry.createAndFill(registry.defaultBlock)
    if (!filler || !validContent(registry, owner, [...rest.slice(0, index), filler, ...rest.slice(index)])) return null
  }
  tr.removeNode(path)
  if (filler) tr.insertNode(path, filler)
  const kids = childrenAt(tr.doc, parent)
  if (index < kids.length) {
    const start = firstPoint(tr.doc, registry, [...parent, index])
    if (start) return caretRange(start)
  }
  for (let i = Math.min(index, kids.length) - 1; i >= 0; i--) {
    const end = lastPoint(tr.doc, registry, [...parent, i])
    if (end) return caretRange(end)
  }
  return null
}

function deleteRow(tr: Transaction): boolean {
  return eachCell(tr, (at, _range, t) => {
    const rows = rowsOf(t.doc, at.table)
    if (rows.length === 1) return removeTable(t, at.table) ?? undefined
    t.removeNode([...at.table, at.row])
    const target = at.row < rows.length - 1 ? at.row : at.row - 1
    const cells = elementsOf(rowsOf(t.doc, at.table)[target]!)
    return cellStart(t.doc, t.registry, cellPath(at, target, Math.min(at.col, cells.length - 1))) ?? undefined
  })
}

function deleteColumn(tr: Transaction): boolean {
  return eachCell(tr, (at, _range, t) => {
    const rows = rowsOf(t.doc, at.table)
    if (widthOf(rows) <= 1) return removeTable(t, at.table) ?? undefined
    // Rows from the last, so earlier row paths stay valid; a row left without cells goes too.
    for (let r = rows.length - 1; r >= 0; r--) {
      const cells = elementsOf(rows[r]!)
      if (at.col >= cells.length) continue
      if (cells.length === 1) t.removeNode([...at.table, r])
      else t.removeNode([...at.table, r, at.col])
    }
    const left = rowsOf(t.doc, at.table)
    const row = Math.min(at.row, left.length - 1)
    const cells = elementsOf(left[row]!)
    return cellStart(t.doc, t.registry, cellPath(at, row, Math.min(at.col, cells.length - 1))) ?? undefined
  })
}

function deleteTable(tr: Transaction): boolean {
  return eachCell(tr, (at, _range, t) => removeTable(t, at.table) ?? undefined)
}

/** The cell at `path` becomes a new cell of `type` holding the same children (moved, so ranges follow). */
function convertCell(tr: Transaction, path: Path, type: string): void {
  const old = getNode(tr.doc, path) as ReadElement
  const target = [...path.slice(0, -1), path[path.length - 1]! + 1]
  tr.insertNode(target, { id: createId(), type, data: structuredClone(old.data) as ElementNode['data'], children: [] })
  const count = childrenAt(tr.doc, path).length
  for (let k = 0; k < count; k++) tr.apply({ type: 'move_node', path: [...path, 0], newPath: [...target, k] })
  tr.removeNode(path)
}

function toggleHeaderRow(tr: Transaction): boolean {
  const done = new Set<string>()
  return eachCell(tr, (at, _range, t) => {
    const id = (getNode(t.doc, at.table) as ReadElement).id
    if (done.has(id)) return
    done.add(id)
    const first = rowsOf(t.doc, at.table)[0]!
    const type = isHeaderRow(first) ? CELL : HEADER
    elementsOf(first).forEach((cell, c) => {
      if (cell.type !== type) convertCell(t, [...at.table, 0, c], type)
    })
  })
}

/**
 * Moves every range in a table to the whole content of the next cell (`dir` 1) or the previous one
 * (-1), row by row. Next in the last cell adds a row (as `addRowAfter` would) and goes into its first
 * cell; previous in the first cell stays. True whenever a range is in a table, so Tab never leaves the
 * editor from a cell.
 */
function goToCell(tr: Transaction, dir: 1 | -1): boolean {
  const sel = tr.selection
  if (!sel || !sel.ranges.some((r) => cellOfRange(tr.doc, r))) return false
  tr.forEachRange((range, t) => {
    const at = cellOfRange(t.doc, range)
    if (!at) return
    const rows = rowsOf(t.doc, at.table)
    const cells = elementsOf(rows[at.row]!)
    let row = at.row
    let col = at.col + dir
    if (col >= cells.length) {
      row++
      col = 0
    } else if (col < 0) {
      row--
      if (row < 0) return range
      col = elementsOf(rows[row]!).length - 1
    }
    if (row >= rows.length) {
      insertRow(t, at.table, row, rowTypesLike(rows[at.row]!, widthOf(rows)))
      return cellStart(t.doc, t.registry, cellPath(at, row, 0)) ?? range
    }
    return cellContent(t.doc, t.registry, cellPath(at, row, col)) ?? range
  })
  return tr.rejected === null
}

const validSize = (n: number): boolean => Number.isInteger(n) && n >= 1

function insertTable(tr: Transaction, { rows = 3, cols = 3, withHeaderRow = false }: InsertTableOptions): boolean {
  if (!validSize(rows) || !validSize(cols) || !tr.selection) return false
  const before = tr.ops.length
  tr.forEachRange((range, t) => {
    const node: ElementNode = {
      id: createId(),
      type: TABLE,
      data: {},
      children: Array.from({ length: rows }, (_, r) =>
        newRow(t.registry, Array.from({ length: cols }, () => (withHeaderRow && r === 0 ? HEADER : CELL))),
      ),
    }
    t.insertBlockNode(node, range)
    const path = findPath(t.doc, node.id)
    if (!path) return
    return cellStart(t.doc, t.registry, [...path, 0, 0]) ?? undefined
  })
  return tr.rejected === null && tr.ops.length > before
}

/** The path of the element with `id` (a depth-first search). */
function findPath(doc: ReadDoc, id: string): Path | null {
  const walk = (nodes: readonly DeepReadonly<Node>[], parent: Path): Path | null => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!
      if (!isElement(n)) continue
      if (n.id === id) return [...parent, i]
      const found = walk(n.children ?? [], [...parent, i])
      if (found) return found
    }
    return null
  }
  return walk(doc.children, [])
}

/**
 * Pads every row of the table at `path` that is shorter than the longest one with empty cells at its
 * end: headers in an all-header row, else plain cells. Never removes anything. Rows holding something
 * other than cells (an unknown type, mid-normalization) are counted by their cells only.
 */
function padRows(table: ReadElement, path: Path, tr: Transaction): void {
  const rows = elementsOf(table)
  const width = Math.max(0, ...rows.map((r) => (r.type === ROW ? childrenOf(r).length : 0)))
  rows.forEach((row, r) => {
    if (row.type !== ROW) return
    const count = childrenOf(row).length
    if (count === 0 || count >= width) return
    const type = isHeaderRow(row) ? HEADER : CELL
    for (let c = count; c < width; c++) tr.insertNode([...path, r, c], emptyCell(tr.registry, type))
  })
}

const attrs = (options: TableOptions) => mergeAttrs(options.HTMLAttributes, {})

/**
 * The table: `content: 'tableRow+'`, rendered as `<table><tbody>…</tbody></table>`.
 *
 * Commands, at every range in a table (others are left alone; false with no ops when none is):
 * `insertTable({ rows, cols, withHeaderRow })` (at every range), `addRowBefore`/`addRowAfter`,
 * `addColumnBefore`/`addColumnAfter`, `deleteRow`, `deleteColumn`, `deleteTable`, `toggleHeaderRow`,
 * `goToNextCell`/`goToPreviousCell`. Several ranges in one row, column or table act on it once.
 * Deleting the last row or column deletes the table.
 *
 * Keys, only with a range in a table: Tab selects the next cell's content (in the last cell it adds a
 * row first), Shift-Tab the previous one. Enter, Backspace and Delete are the core's: cells are
 * isolating, so nothing joins across them.
 */
export const table = definePlugin({
  name: TABLE,
  priority: 120,
  node: { kind: 'block', content: 'tableRow+' },
  options: { HTMLAttributes: {} } as TableOptions,
  commands: () => ({
    /** Inserts a `rows` × `cols` table (default 3 × 3) at every range; each caret goes into its first cell. */
    insertTable:
      (options: InsertTableOptions = {}): Command =>
      ({ tr }) =>
        insertTable(tr, options),
    /** Adds an empty row above the row of every range in a table. */
    addRowBefore: (): Command => ({ tr }) => addRow(tr, false),
    /** Adds an empty row below the row of every range in a table. */
    addRowAfter: (): Command => ({ tr }) => addRow(tr, true),
    /** Adds an empty column left of the column of every range in a table. */
    addColumnBefore: (): Command => ({ tr }) => addColumn(tr, false),
    /** Adds an empty column right of the column of every range in a table. */
    addColumnAfter: (): Command => ({ tr }) => addColumn(tr, true),
    /** Deletes the row of every range in a table (the table with its last row). */
    deleteRow: (): Command => ({ tr }) => deleteRow(tr),
    /** Deletes the column of every range in a table (the table with its last column). */
    deleteColumn: (): Command => ({ tr }) => deleteColumn(tr),
    /** Deletes the innermost table of every range in one. */
    deleteTable: (): Command => ({ tr }) => deleteTable(tr),
    /** Makes the first row of every table holding a range all headers, or all plain cells when it already is. */
    toggleHeaderRow: (): Command => ({ tr }) => toggleHeaderRow(tr),
    /** Selects the next cell's content at every range in a table (Tab); in the last cell, adds a row first. */
    goToNextCell: (): Command => ({ tr }) => goToCell(tr, 1),
    /** Selects the previous cell's content at every range in a table (Shift-Tab); the first cell stays. */
    goToPreviousCell: (): Command => ({ tr }) => goToCell(tr, -1),
  }),
  keymap: (ctx) => ({
    Tab: () => ctx.commands.goToNextCell(),
    'Shift-Tab': () => ctx.commands.goToPreviousCell(),
  }),
  normalize: ([node, path], tr) => {
    if (isElement(node) && node.type === TABLE) padRows(node, path, tr)
  },
  parseHTML: [{ tag: 'table' }],
  renderHTML: (_, { options }) => ['table', attrs(options), ['tbody', 0]],
})

/** A table row: `content: '(tableCell | tableHeader)+'`, `<tr>`. Only in a table (`group: []`). */
export const tableRow = definePlugin({
  name: ROW,
  node: { kind: 'block', content: '(tableCell | tableHeader)+', group: [] },
  options: { HTMLAttributes: {} } as TableOptions,
  parseHTML: [{ tag: 'tr' }],
  renderHTML: (_, { options }) => ['tr', attrs(options), 0],
})

/** A table cell: `content: 'block+'`, isolating, `<td>`. Only in a row (`group: []`). */
export const tableCell = definePlugin({
  name: CELL,
  node: { kind: 'block', content: 'block+', group: [], isolating: true },
  options: { HTMLAttributes: {} } as TableOptions,
  parseHTML: [{ tag: 'td' }],
  renderHTML: (_, { options }) => ['td', attrs(options), 0],
})

/** A header cell: `content: 'block+'`, isolating, `<th>`; also a `<td>` inside a `<thead>`. */
export const tableHeader = definePlugin({
  name: HEADER,
  node: { kind: 'block', content: 'block+', group: [], isolating: true },
  options: { HTMLAttributes: {} } as TableOptions,
  parseHTML: [{ tag: 'th' }, { tag: 'td', priority: 60, getData: (el) => (el.closest('thead') ? {} : false) }],
  renderHTML: (_, { options }) => ['th', attrs(options), 0],
})

/** The four table plugins, in order: pass them all (`plugins: [paragraph, ...tablePlugins]`). */
export const tablePlugins = [table, tableRow, tableCell, tableHeader] as const
