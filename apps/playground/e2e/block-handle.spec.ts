import { expect, test, type Page } from '@playwright/test'
import type { Node } from '@penline/core'
import { collectErrors, getDoc, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  await openScenario(page, 'blockHandle')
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
  'table(tableRow(tableCell(Cell A1, Cell A2), tableCell(Cell B1)))',
  'Last paragraph',
]

const block = (page: Page, id: string) => page.locator(`[data-testid=editor] [data-penline-id="${id}"]`).first()
const handle = (page: Page) => page.locator('[data-penline-block-handle]')
const indicator = (page: Page) => page.locator('[data-penline-drop-indicator]')

async function box(page: Page, id: string) {
  const b = await block(page, id).boundingBox()
  if (!b) throw new Error(`no box for ${id}`)
  return b
}

/** Hovers block `id` and returns the centre of its handle. */
async function hoverHandle(page: Page, id: string) {
  const b = await box(page, id)
  await page.mouse.move(b.x + Math.min(20, b.width / 2), b.y + 4)
  await expect(handle(page)).toBeVisible()
  const h = (await handle(page).boundingBox())!
  return { x: h.x + h.width / 2, y: h.y + h.height / 2 }
}

/**
 * Presses the handle of `from` and moves the pointer so the grabbed block's left edge goes to `left`
 * (the depth to drop at) and the pointer to `y`. Leaves the button down.
 */
async function dragTo(page: Page, from: string, y: number, left?: number) {
  const start = await hoverHandle(page, from)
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
  await expect(handle(page)).toHaveAttribute('aria-label', 'Drag to move, click for actions')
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
  expect((await shape(page))[5]).toBe('table(tableRow(tableCell(Cell A1), tableCell(Cell B1, Cell A2)))')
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

test('clicking the handle selects the block and keeps the editor focused', async ({ page }) => {
  await setCaret(page, [0, 0], 0)
  const h = await hoverHandle(page, 'bh-quote')
  await page.mouse.click(h.x, h.y)
  const sel = await page.evaluate(() => {
    const s = window.editor.state.selection!
    return s.ranges[s.main]
  })
  expect(sel).toEqual({ anchor: { path: [3, 0, 0], offset: 0 }, focus: { path: [3, 0, 0], offset: 'Quoted paragraph'.length } })
  expect(await page.evaluate(() => window.editor.view!.root.contains(document.activeElement))).toBe(true)
})
