import { expect, test, type Page } from '@playwright/test'
import type { ElementNode, Node } from '@penline/core'
import { collectErrors, getDoc, getSelection, getText, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

const popup = (page: Page) => page.locator('[data-penline-slash-menu]')
const options = (page: Page) => popup(page).getByRole('option')
const titles = (page: Page) => options(page).locator('[data-part=title]')

/** The block types of the doc, nested as `type(child, …)` for compact assertions. */
async function shape(page: Page): Promise<string[]> {
  const doc = await getDoc(page)
  const of = (n: Node): string => {
    if ('text' in n) return JSON.stringify(n.text)
    const kids = ((n as ElementNode).children ?? []).map(of)
    return `${(n as ElementNode).type}(${kids.join(', ')})`
  }
  return doc.children.map(of)
}

/** The `slashMenu` story: an intro paragraph and an empty one, with the caret in the empty one. */
async function openSlash(page: Page): Promise<void> {
  await openScenario(page, 'slashMenu')
  await expect.poll(() => getText(page)).toBe('Type / below to insert a block.\n')
  await setCaret(page, [1, 0], 0)
}

test('typing / opens the menu with grouped commands; the editor points at the highlighted option', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('/')
  await expect(popup(page)).toBeVisible()
  // No Text item: the line is a paragraph already.
  await expect(titles(page).first()).toHaveText('Quote')
  await expect(popup(page).getByRole('group')).toHaveCount(3)
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true')
  const id = await options(page).first().getAttribute('id')
  await expect(page.getByTestId('editor')).toHaveAttribute('aria-activedescendant', id!)
  // Below the trigger, aligned with it.
  const trigger = (await page.locator('[data-testid=editor] .penline-slash-query').boundingBox())!
  const box = (await popup(page).boundingBox())!
  expect(Math.abs(box.x - trigger.x)).toBeLessThanOrEqual(2)
  expect(box.y).toBeGreaterThanOrEqual(trigger.y + trigger.height - 1)
})

test('/quo filters to Quote; Enter turns the line into a quote; undo restores /quo, redo the quote', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('/quo')
  await expect(titles(page)).toHaveText(['Quote'])
  await page.keyboard.press('Enter')
  await expect(popup(page)).toHaveCount(0)
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'blockquote(paragraph(""))'])
  // The caret is in the quote: typing goes there.
  await page.keyboard.type('Quoted')
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'blockquote(paragraph("Quoted"))'])
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'blockquote(paragraph(""))'])
  // One step: the quote and the deleted /quo come back together.
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'paragraph("/quo")'])
  expect(await getSelection(page)).toMatchObject({ focus: { path: [1, 0], offset: 4 } })
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'blockquote(paragraph(""))'])
})

test('Escape closes the menu and keeps the text; typing on does not reopen it', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('/cod')
  await expect(titles(page)).toHaveText(['Code block'])
  await page.keyboard.press('Escape')
  await expect(popup(page)).toHaveCount(0)
  expect(await getText(page)).toBe('Type / below to insert a block.\n/cod')
  await page.keyboard.type('e')
  await expect(popup(page)).toHaveCount(0)
  // Enter is the editor's again: it splits the block.
  await page.keyboard.press('Enter')
  expect(await getText(page)).toBe('Type / below to insert a block.\n/code\n')
})

test('/ in the middle of a word does not open; after a space it does', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('and/or')
  await expect(popup(page)).toHaveCount(0)
  await page.keyboard.type(' /')
  await expect(popup(page)).toBeVisible()
})

test('ArrowDown and Tab run a list item from the filtered menu; undo restores the /query text', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('/list')
  await expect(titles(page)).toHaveText(['Bulleted list', 'Numbered list', 'To-do list'])
  await page.keyboard.press('ArrowDown')
  await expect(options(page).nth(1)).toHaveAttribute('data-selected', '')
  await page.keyboard.press('Tab')
  await expect(popup(page)).toHaveCount(0)
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'orderedList(listItem(paragraph("")))'])
  // One undo step: the list and the deleted /list come back together; undo does not reopen the menu.
  await page.keyboard.press('ControlOrMeta+z')
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'paragraph("/list")'])
  await expect(popup(page)).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect(await shape(page)).toEqual(['paragraph("Type / below to insert a block.")', 'orderedList(listItem(paragraph("")))'])
  await page.keyboard.type('One')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Two')
  expect(await shape(page)).toEqual([
    'paragraph("Type / below to insert a block.")',
    'orderedList(listItem(paragraph("One")), listItem(paragraph("Two")))',
  ])
})

test('Backspace over the / closes the menu', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('/')
  await expect(popup(page)).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(popup(page)).toHaveCount(0)
  expect(await getText(page)).toBe('Type / below to insert a block.\n')
})

test('opens in a table cell; not in a code block', async ({ page }) => {
  await openScenario(page, 'table')
  // The first header cell's paragraph: table [1], row 0, cell 0, paragraph 0, text 0.
  await setCaret(page, [1, 0, 0, 0, 0], 0)
  await page.keyboard.type('/')
  await expect(popup(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await openScenario(page, 'codeBlock')
  const code = (await getDoc(page)).children.findIndex((b) => b.type === 'codeBlock')
  await setCaret(page, [code, 0], 0)
  await page.keyboard.type('/')
  await expect(popup(page)).toHaveCount(0)
})

test('clicking an option runs it and keeps the focus in the editor', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('/tab')
  await expect(titles(page)).toHaveText(['Table'])
  await options(page).first().click()
  await expect(popup(page)).toHaveCount(0)
  const blocks = await shape(page)
  expect(blocks[1]).toMatch(/^table\(tableRow\(tableHeader/)
  expect(await getText(page)).not.toContain('/tab')
  await page.keyboard.type('Name')
  const doc = await getDoc(page)
  const firstCell = (((doc.children[1] as ElementNode).children![0] as ElementNode).children![0] as ElementNode).children![0] as ElementNode
  expect((firstCell.children![0] as { text: string }).text).toBe('Name')
})

test('with no match the menu says so and Enter splits the line', async ({ page }) => {
  await openSlash(page)
  await page.keyboard.type('/zzz')
  await expect(popup(page).locator('[data-part=empty]')).toHaveText('No results')
  await page.keyboard.press('Enter')
  await expect(popup(page)).toHaveCount(0)
  expect(await getText(page)).toBe('Type / below to insert a block.\n/zzz\n')
})

test('the mention popup and the slash menu are never open together', async ({ page }) => {
  const open = () =>
    page.evaluate(() => [
      window.editor.getPluginState<{ open: boolean }>('mention').open,
      window.editor.getPluginState<{ open: boolean }>('slashMenu').open,
    ])
  await openSlash(page)
  await page.keyboard.type('@an/')
  expect(await open()).toEqual([true, false])
  await expect(popup(page)).toHaveCount(0)
  await page.keyboard.type(' /')
  expect(await open()).toEqual([false, true])
  await expect(popup(page)).toBeVisible()
  await expect(page.locator('[data-penline-mention-suggestion]')).toHaveCount(0)
})
