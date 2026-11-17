import { expect, test, type Page } from '@playwright/test'
import type { ElementNode } from '@penline/core'
import { collectErrors, focusEnd, getDoc, openScenario } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

const buttons = async (page: Page) => (await getDoc(page)).children.filter((b) => b.type === 'button') as ElementNode[]
const control = (page: Page) => page.locator('[data-testid=editor] [data-penline-button-view] [data-penline-button]')
const labelInput = (page: Page) => page.locator('[data-testid=editor] input[aria-label="Button label"]')

async function pasteHtml(page: Page, html: string): Promise<void> {
  await page.evaluate((html) => {
    const dt = new DataTransfer()
    dt.setData('text/html', html)
    window.editor.view!.root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, html)
}

test.describe('button', () => {
  test.beforeEach(async ({ page }) => {
    await openScenario(page, 'empty')
    await focusEnd(page)
  })

  test('the toolbar inserts a button; undo removes it', async ({ page }) => {
    await page.keyboard.type('abc')
    await page.getByTestId('button').click()
    expect((await buttons(page))[0]!.data).toEqual({ label: 'Button', href: 'https://example.com' })
    await expect(control(page)).toHaveText('Button')
    await expect(control(page)).toHaveAttribute('role', 'button')
    await page.getByTestId('undo').click()
    expect(await buttons(page)).toHaveLength(0)
  })

  test('clicking selects the button and shows the editor; clicking never navigates', async ({ page }) => {
    await page.getByTestId('button').click()
    const url = page.url()
    await expect(labelInput(page)).toHaveCount(0)
    await control(page).click()
    expect(page.url()).toBe(url)
    await expect(labelInput(page)).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { buttonActions?: unknown[] }).buttonActions?.length)).toBe(1)
  })

  test('editing the label in the view commits one undo step', async ({ page }) => {
    await page.getByTestId('button').click()
    await control(page).click()
    await labelInput(page).fill('Sign up')
    await labelInput(page).press('Enter')
    expect((await buttons(page))[0]!.data.label).toBe('Sign up')
    await expect(control(page)).toHaveText('Sign up')
    await page.getByTestId('undo').click()
    expect((await buttons(page))[0]!.data.label).toBe('Button')
  })

  test('the style select and an emptied link update the node', async ({ page }) => {
    await page.getByTestId('button').click()
    await control(page).click()
    await page.locator('[data-testid=editor] [data-penline-button-editor] select').selectOption('secondary')
    await expect.poll(async () => (await buttons(page))[0]!.data.variant).toBe('secondary')
    const href = page.locator('[data-testid=editor] input[aria-label="Button link"]')
    await href.fill('')
    await href.press('Enter')
    await expect.poll(async () => (await buttons(page))[0]!.data).toEqual({ label: 'Button', variant: 'secondary' })
    await expect(control(page)).toHaveJSProperty('tagName', 'BUTTON')
  })

  test('Backspace removes a selected button', async ({ page }) => {
    await page.getByTestId('button').click()
    await control(page).click()
    await page.keyboard.press('Backspace')
    await expect.poll(() => buttons(page)).toHaveLength(0)
  })

  test('pasted <a role=button> html becomes a button; an unsafe href is dropped', async ({ page }) => {
    await pasteHtml(page, '<p>x</p><a role="button" href="https://x.test/go" data-variant="secondary">Go</a>')
    await expect.poll(async () => (await buttons(page))[0]?.data).toEqual({ label: 'Go', href: 'https://x.test/go', variant: 'secondary' })
    await pasteHtml(page, '<a role="button" href="javascript:alert(1)">Evil</a>')
    await expect.poll(async () => (await buttons(page)).at(-1)?.data).toEqual({ label: 'Evil' })
    expect(JSON.stringify(await getDoc(page))).not.toContain('javascript')
  })

  test('the story shows both a link button and a plain one', async ({ page }) => {
    await openScenario(page, 'dividerButton')
    const doc = await getDoc(page)
    expect(doc.children.map((b) => b.type)).toEqual(['paragraph', 'divider', 'paragraph', 'button', 'button', 'paragraph'])
    await expect(page.locator('[data-testid=editor] a[role=button]')).toHaveCount(1)
    await expect(page.locator('[data-testid=editor] button[data-penline-button]')).toHaveCount(1)
    await expect(page.locator('[data-testid=editor] hr')).toHaveCount(1)
  })
})
