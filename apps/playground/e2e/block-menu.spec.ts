import { expect, test, type Page } from '@playwright/test'
import type { Node } from '@penline/core'
import { collectErrors, getDoc, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  await openScenario(page, 'blockMenu')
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
const handle = (page: Page) => page.locator('[data-penline-block-handle]')
const menu = (page: Page) => page.locator('[data-penline-block-menu] [role=menu]')
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const editorFocused = (page: Page) => page.evaluate(() => window.editor.view!.root.contains(document.activeElement))

/** Hovers block `id` and clicks its handle: the menu opens for that block. */
async function openMenu(page: Page, id: string) {
  const b = await block(page, id).boundingBox()
  if (!b) throw new Error(`no box for ${id}`)
  await page.mouse.move(b.x + Math.min(20, b.width / 2), b.y + 4)
  await expect(handle(page)).toBeVisible()
  await expect(handle(page)).toHaveAttribute('aria-haspopup', 'menu')
  const h = (await handle(page).boundingBox())!
  await page.mouse.click(h.x + h.width / 2, h.y + h.height / 2)
  await expect(menu(page)).toBeVisible()
  await expect(menu(page)).toBeFocused()
}

test('a click on the handle opens the menu at the handle, focused, with the items for that block', async ({ page }) => {
  await setCaret(page, [0, 0], 0)
  await openMenu(page, 'bh-second')
  const h = (await handle(page).boundingBox())!
  const m = (await page.locator('[data-penline-block-menu]').boundingBox())!
  expect(Math.abs(m.x - h.x)).toBeLessThan(2)
  expect(m.y).toBeGreaterThanOrEqual(h.y + h.height - 1)
  await expect(page.locator('[data-penline-block-menu] [role=menuitem] [data-part=title]')).toHaveText([
    'Bulleted list',
    'Numbered list',
    'To-do list',
    'Toggle',
    'Quote',
    'Code block',
    'Duplicate',
    'Delete',
  ])
})

test('turn a paragraph into a quote; one undo restores it', async ({ page }) => {
  await setCaret(page, [0, 0], 3)
  await openMenu(page, 'bh-second')
  await item(page, 'Quote').click()
  await expect(menu(page)).toHaveCount(0)
  expect((await shape(page))[1]).toBe('blockquote(Second paragraph)')
  expect(await editorFocused(page)).toBe(true)
  // The caret stayed where it was.
  const caret = await page.evaluate(() => window.editor.state.selection!.ranges[0])
  expect(caret).toEqual({ anchor: { path: [0, 0], offset: 3 }, focus: { path: [0, 0], offset: 3 } })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

test('turn a list item into a paragraph (keyboard: arrows and Enter)', async ({ page }) => {
  await openMenu(page, 'bh-two')
  await expect(item(page, 'Text')).toHaveAttribute('data-selected', '')
  await page.keyboard.press('Enter')
  const s = await shape(page)
  expect(s[2]).toBe('bulletList(listItem(Item one, bulletList(listItem(Nested item))))')
  expect(s[3]).toBe('Item two')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

test('duplicate a nested block: a copy with a fresh id right after it', async ({ page }) => {
  await openMenu(page, 'bh-quoted')
  await item(page, 'Duplicate').click()
  const doc = await getDoc(page)
  expect(show(doc.children[3]!)).toBe('blockquote(Quoted paragraph, Quoted paragraph)')
  const quote = doc.children[3] as { children: { id: string }[] }
  expect(quote.children[0]!.id).toBe('bh-quoted')
  expect(quote.children[1]!.id).not.toBe('bh-quoted')
  // The caret is at the start of the copy.
  const caret = await page.evaluate(() => window.editor.state.selection!.ranges[0])
  expect(caret).toEqual({ anchor: { path: [3, 1, 0], offset: 0 }, focus: { path: [3, 1, 0], offset: 0 } })
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

test('delete a block; the caret goes to the next one; undo restores it', async ({ page }) => {
  await openMenu(page, 'bh-second')
  await item(page, 'Delete').click()
  const s = await shape(page)
  expect(s.slice(0, 2)).toEqual(['First paragraph', INITIAL[2]])
  expect(await editorFocused(page)).toBe(true)
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(INITIAL)
})

test('Alt-F10 then Enter opens the menu by keyboard; Escape gives the focus back to the handle, then the editor', async ({ page }) => {
  await setCaret(page, [1, 0], 2)
  await page.keyboard.press('Alt+F10')
  await expect(handle(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu(page)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(item(page, 'Numbered list')).toHaveAttribute('data-selected', '')
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(handle(page)).toBeFocused()
  await page.keyboard.press('Escape')
  expect(await editorFocused(page)).toBe(true)
  expect(await shape(page)).toEqual(INITIAL)
})

test('Escape after a click closes the menu and focuses the editor; a click outside closes it', async ({ page }) => {
  await openMenu(page, 'bh-first')
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  expect(await editorFocused(page)).toBe(true)
  await openMenu(page, 'bh-first')
  await page.mouse.click(5, 5)
  await expect(menu(page)).toHaveCount(0)
  expect(await shape(page)).toEqual(INITIAL)
})

test('clicking the handle of the open block again closes the menu', async ({ page }) => {
  await openMenu(page, 'bh-first')
  const h = (await handle(page).boundingBox())!
  await page.mouse.click(h.x + h.width / 2, h.y + h.height / 2)
  await expect(page.locator('[data-penline-block-menu]')).toHaveCount(0)
  expect(await editorFocused(page)).toBe(true)
})
