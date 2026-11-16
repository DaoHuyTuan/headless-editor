import { expect, test, type Page } from '@playwright/test'
import { collectErrors, focusEnd, getDoc, getSelection, openScenario } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

const types = async (page: Page) => (await getDoc(page)).children.map((b) => b.type)
const rule = (page: Page) => page.locator('[data-testid=editor] hr')

async function pasteHtml(page: Page, html: string): Promise<void> {
  await page.evaluate((html) => {
    const dt = new DataTransfer()
    dt.setData('text/html', html)
    window.editor.view!.root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, html)
}

test.describe('divider', () => {
  test.beforeEach(async ({ page }) => {
    await openScenario(page, 'empty')
    await focusEnd(page)
  })

  for (const marker of ['---', '***', '___']) {
    test(`typing ${marker} in an empty paragraph makes a divider and the caret moves below it`, async ({ page }) => {
      await page.keyboard.type('before')
      await page.keyboard.press('Enter')
      await page.keyboard.type(marker)
      expect(await types(page)).toEqual(['paragraph', 'divider', 'paragraph'])
      await expect(rule(page)).toHaveCount(1)
      await page.keyboard.type('after')
      const doc = await getDoc(page)
      expect((doc.children[2]!.children![0] as { text: string }).text).toBe('after')
    })
  }

  test('one undo reverts the rule but keeps the typed text', async ({ page }) => {
    await page.keyboard.type('---')
    expect(await types(page)).toEqual(['divider', 'paragraph'])
    await page.getByTestId('undo').click()
    expect(await types(page)).toEqual(['paragraph'])
    expect(JSON.stringify(await getDoc(page))).toContain('"---"')
  })

  test('the toolbar inserts a divider after the caret block; undo removes it and restores the caret', async ({ page }) => {
    await page.keyboard.type('abc')
    const before = await getSelection(page)
    await page.getByTestId('divider').click()
    expect(await types(page)).toEqual(['paragraph', 'divider', 'paragraph'])
    await page.getByTestId('undo').click()
    expect(await types(page)).toEqual(['paragraph'])
    expect(await getSelection(page)).toEqual(before)
  })

  test('clicking selects the divider; Backspace removes it', async ({ page }) => {
    await page.keyboard.type('a')
    await page.getByTestId('divider').click()
    await rule(page).click()
    expect(await page.evaluate(() => window.editor.state.selection!.ranges[0]!.node)).toEqual([1])
    await page.keyboard.press('Backspace')
    expect(await types(page)).not.toContain('divider')
    await expect(rule(page)).toHaveCount(0)
  })

  test('Delete removes a selected divider too', async ({ page }) => {
    await page.keyboard.type('a')
    await page.getByTestId('divider').click()
    await rule(page).click()
    await page.keyboard.press('Delete')
    expect(await types(page)).not.toContain('divider')
  })

  test('pasted <hr> html becomes a divider, and undo removes it', async ({ page }) => {
    await page.keyboard.type('a')
    await pasteHtml(page, '<p>x</p><hr><p>y</p>')
    expect(await types(page)).toContain('divider')
    await expect(rule(page)).toHaveCount(1)
    await page.getByTestId('undo').click()
    expect(await types(page)).not.toContain('divider')
  })
})
