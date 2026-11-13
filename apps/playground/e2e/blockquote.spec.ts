import { expect, test, type Page } from '@playwright/test'
import type { ElementNode } from '@penline/core'
import { collectErrors, focusEnd, getDoc, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

const textOf = (n: ElementNode): string =>
  (n.children ?? []).map((c) => ('text' in c ? c.text : textOf(c as ElementNode))).join('')

/** The doc as `type:text` for textblocks and `type[...]` for containers, e.g. `["paragraph:a","blockquote[paragraph:b]"]`. */
async function shape(page: Page): Promise<string[]> {
  const show = (n: ElementNode): string => {
    const kids = (n.children ?? []) as ElementNode[]
    return kids.length > 0 && kids.every((k) => 'type' in k && 'children' in k)
      ? `${n.type}[${kids.map(show).join(',')}]`
      : `${n.type}:${textOf(n)}`
  }
  return (await getDoc(page)).children.map((b) => show(b as ElementNode))
}

/** The empty story, with the caret in its one empty paragraph. */
async function openEmpty(page: Page): Promise<void> {
  await openScenario(page, 'empty')
  await focusEnd(page)
}

const shortcut = process.platform === 'darwin' ? 'Meta+Shift+B' : 'Control+Shift+B'

test('typing "> " wraps the paragraph in a quote, and the text goes inside it', async ({ page }) => {
  await openEmpty(page)
  await page.keyboard.type('> hello')
  expect(await shape(page)).toEqual(['blockquote[paragraph:hello]'])
  await expect(page.locator('[data-testid=editor] blockquote')).toHaveCount(1)
})

test('Enter inside a quote adds a paragraph; Enter in the empty last one leaves the quote', async ({ page }) => {
  await openEmpty(page)
  await page.keyboard.type('> one')
  await page.keyboard.press('Enter')
  await page.keyboard.type('two')
  expect(await shape(page)).toEqual(['blockquote[paragraph:one,paragraph:two]'])
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  expect(await shape(page)).toEqual(['blockquote[paragraph:one,paragraph:two]', 'paragraph:'])
  await page.keyboard.type('out')
  expect(await shape(page)).toEqual(['blockquote[paragraph:one,paragraph:two]', 'paragraph:out'])
})

test('Backspace at the start of the first paragraph lifts it out of the quote', async ({ page }) => {
  await openEmpty(page)
  await page.keyboard.type('> one')
  await page.keyboard.press('Enter')
  await page.keyboard.type('two')
  await setCaret(page, [0, 0, 0], 0)
  await page.keyboard.press('Backspace')
  expect(await shape(page)).toEqual(['paragraph:one', 'blockquote[paragraph:two]'])
})

test('the shortcut quotes and unquotes the block holding the caret', async ({ page }) => {
  await openScenario(page, 'paragraphs')
  await setCaret(page, [0, 0], 1)
  const before = await shape(page)
  await page.keyboard.press(shortcut)
  const quoted = await shape(page)
  expect(quoted[0]).toBe(`blockquote[${before[0]}]`)
  expect(quoted.slice(1)).toEqual(before.slice(1))
  await page.keyboard.press(shortcut)
  expect(await shape(page)).toEqual(before)
})

test('the toolbar button toggles the quote', async ({ page }) => {
  await openEmpty(page)
  await page.keyboard.type('x')
  await page.getByTestId('blockquote').click()
  expect(await shape(page)).toEqual(['blockquote[paragraph:x]'])
  await page.getByTestId('blockquote').click()
  expect(await shape(page)).toEqual(['paragraph:x'])
})

test('pasted <blockquote> HTML becomes a quote', async ({ page }) => {
  await openEmpty(page)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<blockquote><p>a</p><p>b</p></blockquote>')
    dt.setData('text/plain', 'a\nb')
    window.editor.view!.root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  expect(await shape(page)).toEqual(['blockquote[paragraph:a,paragraph:b]'])
})

test('undo reverts the quote rule step by step', async ({ page }) => {
  await openEmpty(page)
  await page.keyboard.type('> ')
  expect(await shape(page)).toEqual(['blockquote[paragraph:]'])
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Z' : 'Control+Z')
  expect(await shape(page)).toEqual(['paragraph:> '])
})

test('the story renders a <blockquote> element with its two paragraphs', async ({ page }) => {
  await openScenario(page, 'blockquote')
  await expect(page.locator('[data-testid=editor] blockquote p')).toHaveCount(2)
})
