import { expect, test, type Page } from '@playwright/test'
import type { Node } from '@penline/core'
import { collectErrors, getDoc, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  await openScenario(page, 'dnd')
  // Picking the story in the sidebar may scroll the page: measure from the top.
  await page.evaluate(() => window.scrollTo(0, 0))
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

/** A compact picture of a node: a textblock is its text, a container `type(children)`. */
function show(node: Node): string {
  if ('text' in node) return node.text
  const kids = node.children ?? []
  if (kids.length > 0 && kids.every((k) => 'text' in k)) return kids.map((k) => ('text' in k ? k.text : '')).join('')
  return `${node.type}(${kids.map(show).join(', ')})`
}
const shape = async (page: Page) => (await getDoc(page)).children.map(show)
const INITIAL = [
  'First paragraph',
  'Second paragraph',
  'bulletList(listItem(Item one, bulletList(listItem(Nested item))), listItem(Item two))',
  'blockquote(Quoted paragraph)',
  'toggle(Toggle summary, toggleBody(Inside the toggle))',
  'table(tableRow(tableCell(Cell A1, Cell A2), tableCell(Cell B1, Cell B2)))',
  'Last paragraph',
]

const block = (page: Page, id: string) => page.locator(`[data-testid=editor] [data-penline-id="${id}"]`).first()
const handle = (page: Page) => page.locator('[data-penline-drag-handle]')
const indicator = (page: Page) => page.locator('[data-penline-drop-indicator]')

async function box(page: Page, id: string) {
  const b = await block(page, id).boundingBox()
  if (!b) throw new Error(`no box for ${id}`)
  return b
}

/** Hovers block `id` (or the gutter left of it) and returns the centre of its handle. */
async function hoverHandle(page: Page, id: string, gutter = false) {
  const b = await box(page, id)
  if (gutter) await page.mouse.move(b.x - 6, b.y + Math.min(10, b.height / 2))
  else await page.mouse.move(b.x + Math.min(20, b.width / 2), b.y + 4)
  await expect(handle(page)).toBeVisible()
  const h = (await handle(page).boundingBox())!
  return { x: h.x + h.width / 2, y: h.y + h.height / 2 }
}

/**
 * Presses the handle of `from` and moves the pointer so the grabbed block's left edge goes to `left`
 * (the depth to drop at) and the pointer to `y`. Leaves the button down.
 */
async function dragTo(page: Page, from: string, y: number, left?: number, gutter = false) {
  const start = await hoverHandle(page, from, gutter)
  const fromBox = await box(page, from)
  const x = left === undefined ? start.x : start.x + (left - fromBox.x)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x, start.y + 8, { steps: 2 })
  await page.mouse.move(x, y, { steps: 8 })
}

test('hovering a block shows its handle at its first line, left of it', async ({ page }) => {
  expect(await shape(page)).toEqual(INITIAL)
  await hoverHandle(page, 'bh-second')
  const h = (await handle(page).boundingBox())!
  const b = await box(page, 'bh-second')
  expect(h.x + h.width).toBeLessThanOrEqual(b.x + 1)
  expect(Math.abs(h.y - b.y)).toBeLessThan(8)
  await expect(handle(page)).toHaveAttribute('aria-label', 'Drag or open actions for paragraph')
  // A list item's text shows the item's handle; a nested block its own.
  await hoverHandle(page, 'bh-inner-p')
  const item = await box(page, 'bh-inner')
  const h2 = (await handle(page).boundingBox())!
  expect(h2.x + h2.width).toBeLessThanOrEqual(item.x + 1)
})

test('drag a paragraph below another; the id is kept; one undo restores it', async ({ page }) => {
  const second = await box(page, 'bh-second')
  await dragTo(page, 'bh-first', second.y + second.height - 3)
  await expect(indicator(page)).toBeVisible()
  await expect(handle(page)).toHaveAttribute('data-dragging', '')
  await page.mouse.up()
  await expect(indicator(page)).toHaveCount(0)
  const moved = await shape(page)
  expect(moved.slice(0, 2)).toEqual(['Second paragraph', 'First paragraph'])
  expect((await getDoc(page)).children[1]!).toMatchObject({ id: 'bh-first' })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

test('Escape cancels a drag', async ({ page }) => {
  const last = await box(page, 'bh-last')
  await dragTo(page, 'bh-first', last.y + last.height - 3)
  await expect(indicator(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(indicator(page)).toHaveCount(0)
  await page.mouse.up()
  expect(await shape(page)).toEqual(INITIAL)
})

test('drag a paragraph into a list item, then out again', async ({ page }) => {
  const title = await box(page, 'bh-two-p')
  await dragTo(page, 'bh-second', title.y + title.height - 3, title.x)
  await expect(indicator(page)).toBeVisible()
  const line = (await indicator(page).boundingBox())!
  expect(Math.abs(line.x - title.x)).toBeLessThan(2)
  await page.mouse.up()
  expect((await shape(page))[1]).toBe('bulletList(listItem(Item one, bulletList(listItem(Nested item))), listItem(Item two, Second paragraph))')

  const last = await box(page, 'bh-last')
  await dragTo(page, 'bh-second', last.y + last.height - 3, last.x)
  await page.mouse.up()
  const out = await shape(page)
  expect(out[1]).toBe('bulletList(listItem(Item one, bulletList(listItem(Nested item))), listItem(Item two))')
  expect(out[out.length - 1]).toBe('Second paragraph')
})

test('drag the nested item out of its list: the emptied nested list goes', async ({ page }) => {
  const two = await box(page, 'bh-two')
  await dragTo(page, 'bh-inner', two.y + two.height - 3, two.x)
  await page.mouse.up()
  expect((await shape(page))[2]).toBe('bulletList(listItem(Item one), listItem(Item two), listItem(Nested item))')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

test('drag a block inside a table, from one cell to another', async ({ page }) => {
  const b1 = await box(page, 'bh-b1')
  await dragTo(page, 'bh-a2', b1.y + b1.height - 3, b1.x)
  await expect(indicator(page)).toBeVisible()
  await page.mouse.up()
  expect((await shape(page))[5]).toBe('table(tableRow(tableCell(Cell A1), tableCell(Cell B1, Cell A2, Cell B2)))')
})

test('no indicator where a drop is invalid: a list item over the doc level stays put', async ({ page }) => {
  const quote = await box(page, 'bh-quote')
  const first = await box(page, 'bh-first')
  await dragTo(page, 'bh-two', quote.y + quote.height + 2, first.x)
  // The nearest valid place for a list item is in a list: the indicator never sits at the doc level.
  const line = await indicator(page).boundingBox()
  if (line) expect(line.x).toBeGreaterThan(first.x + 4)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await shape(page)).toEqual(INITIAL)
})

test('keyboard: Mod-Shift-ArrowUp / ArrowDown move the caret block', async ({ page }) => {
  await setCaret(page, [1, 0], 3)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowUp')
  expect((await shape(page)).slice(0, 2)).toEqual(['Second paragraph', 'First paragraph'])
  await page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
  await page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
  expect((await shape(page)).slice(0, 3)).toEqual([
    'First paragraph',
    'bulletList(listItem(Item one, bulletList(listItem(Nested item))), listItem(Item two))',
    'Second paragraph',
  ])
  // The caret stayed in the moved paragraph, and typing goes there.
  await page.keyboard.type('!')
  expect((await shape(page))[2]).toBe('Sec!ond paragraph')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

// The Drag and drop story registers no block menu: activating the handle selects its block.
test('without a block menu, clicking the handle selects the block and keeps the editor focused', async ({ page }) => {
  await setCaret(page, [0, 0], 0)
  const h = await hoverHandle(page, 'bh-quote')
  await expect(handle(page)).not.toHaveAttribute('aria-haspopup')
  await page.mouse.click(h.x, h.y)
  const sel = await page.evaluate(() => {
    const s = window.editor.state.selection!
    return s.ranges[s.main]
  })
  expect(sel).toEqual({ anchor: { path: [3, 0, 0], offset: 0 }, focus: { path: [3, 0, 0], offset: 'Quoted paragraph'.length } })
  expect(await page.evaluate(() => window.editor.view!.root.contains(document.activeElement))).toBe(true)
  await expect(page.locator('[data-penline-block-menu]')).toHaveCount(0)
})

// The Block menu story registers @penline/block-menu: a click opens its menu.
test('clicking the handle activates it for that block: the block menu opens, the selection stays', async ({ page }) => {
  await openScenario(page, 'blockMenu')
  await page.evaluate(() => window.scrollTo(0, 0))
  await setCaret(page, [0, 0], 0)
  const h = await hoverHandle(page, 'bh-quote')
  await page.mouse.click(h.x, h.y)
  await expect(page.locator('[data-penline-block-menu] [role=menu]')).toBeFocused()
  const state = await page.evaluate(() => {
    const s = window.editor.state.selection!
    const menu = (window.editor.storage as unknown as { blockMenu: { getState(): { block: { id: string } | null } } }).blockMenu
    return { range: s.ranges[s.main], block: menu.getState().block?.id }
  })
  expect(state).toEqual({ range: { anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 0 } }, block: 'bh-quoted' })
})

test('drag a block of the second column (its handle sits over the first column)', async ({ page }) => {
  const a2 = await box(page, 'bh-a2')
  await dragTo(page, 'bh-b2', a2.y + a2.height - 3, a2.x)
  await expect(indicator(page)).toBeVisible()
  await page.mouse.up()
  expect((await shape(page))[5]).toBe('table(tableRow(tableCell(Cell A1, Cell A2, Cell B2), tableCell(Cell B1)))')
})

test('the gutter beside a table grabs the whole table', async ({ page }) => {
  const first = await box(page, 'bh-first')
  await dragTo(page, 'bh-table', first.y + 2, first.x, true)
  await page.mouse.up()
  const out = await shape(page)
  expect(out[0]).toBe(INITIAL[5])
  expect(out.slice(1)).toEqual([...INITIAL.slice(0, 5), INITIAL[6]])
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

test('the gutter beside a list grabs the whole list', async ({ page }) => {
  const quote = await box(page, 'bh-quote')
  await dragTo(page, 'bh-list', quote.y + quote.height + 4, quote.x, true)
  await page.mouse.up()
  expect((await shape(page)).slice(2, 4)).toEqual([INITIAL[3], INITIAL[2]])
})

test('drag-selecting text across blocks keeps the native selection', async ({ page }) => {
  const first = await box(page, 'bh-first')
  const second = await box(page, 'bh-second')
  await page.mouse.move(first.x + 3, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(first.x + 60, first.y + first.height / 2, { steps: 4 })
  await page.mouse.move(second.x + 60, second.y + second.height / 2, { steps: 6 })
  await page.mouse.up()
  const native = await page.evaluate(() => document.getSelection()!.toString())
  expect(native).toContain('paragraph')
  expect(native).toContain('Sec')
  const sel = await page.evaluate(() => {
    const s = window.editor.state.selection!
    return s.ranges[s.main]!
  })
  expect(sel.anchor.path).toEqual([0, 0])
  expect(sel.focus.path).toEqual([1, 0])
})

test('Alt-F10 focuses the caret block’s handle; ArrowDown moves the block, announced; Escape returns', async ({ page }) => {
  await setCaret(page, [0, 0], 2)
  await page.keyboard.press('Alt+F10')
  await expect(handle(page)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  expect((await shape(page)).slice(0, 2)).toEqual(['Second paragraph', 'First paragraph'])
  await expect(page.locator('[data-penline-drag-handle-status]')).toHaveText('Paragraph moved down')
  await expect(handle(page)).toBeFocused()
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => window.editor.view!.root.contains(document.activeElement))).toBe(true)
})

test('stories other than Drag and drop and Block menu have no handle and no block-move keys', async ({ page }) => {
  await openScenario(page, 'paragraphs')
  await page.evaluate(() => window.scrollTo(0, 0))
  const before = (await getDoc(page)).children.map(show)
  expect(before.length).toBeGreaterThan(1)
  const first = page.locator('[data-testid=editor] > *').first()
  const b = (await first.boundingBox())!
  await page.mouse.move(b.x + Math.min(20, b.width / 2), b.y + 4)
  await page.mouse.move(b.x - 6, b.y + Math.min(10, b.height / 2))
  await expect(handle(page)).toHaveCount(0)
  await setCaret(page, [0, 0], 1)
  await page.keyboard.press('ControlOrMeta+Shift+ArrowDown')
  expect((await getDoc(page)).children.map(show)).toEqual(before)
  expect(await page.evaluate(() => (window.editor.storage as Record<string, unknown>).dnd)).toBeUndefined()
})
