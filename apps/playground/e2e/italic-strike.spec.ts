import { expect, test, type Page } from '@playwright/test'
import type { ElementNode } from '@penline/core'
import { collectErrors, focusEnd, getDoc, getText, openPlayground } from './helpers'

let errors: string[]

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  await openPlayground(page)
  await focusEnd(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

const mark = (type: string) => ({ type, data: {} })
const leaves = async (page: Page) => ((await getDoc(page)).children[0] as ElementNode).children
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function selectLeft(page: Page, n: number) {
  for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowLeft')
}

test('Mod-i italicizes the selection and toggles it off', async ({ page }) => {
  await page.keyboard.type('hello world')
  await selectLeft(page, 5)
  await page.keyboard.press(`${MOD}+i`)
  expect(await leaves(page)).toEqual([
    { text: 'hello ', marks: [] },
    { text: 'world', marks: [mark('italic')] },
  ])
  await expect(page.locator('[data-testid=editor] em')).toHaveText('world')
  await expect(page.getByTestId('italic')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press(`${MOD}+i`)
  expect(await leaves(page)).toEqual([{ text: 'hello world', marks: [] }])
})

test('Mod-Shift-s strikes the selection and toggles it off', async ({ page }) => {
  await page.keyboard.type('hello world')
  await selectLeft(page, 5)
  await page.keyboard.press(`${MOD}+Shift+s`)
  expect(await leaves(page)).toEqual([
    { text: 'hello ', marks: [] },
    { text: 'world', marks: [mark('strike')] },
  ])
  await expect(page.locator('[data-testid=editor] s')).toHaveText('world')
  await expect(page.getByTestId('strike')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press(`${MOD}+Shift+s`)
  expect(await leaves(page)).toEqual([{ text: 'hello world', marks: [] }])
})

test('all three marks nest as strong > em > s', async ({ page }) => {
  await page.keyboard.type('abc')
  await page.keyboard.press(`${MOD}+a`)
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+Shift+s`)
  await page.keyboard.press(`${MOD}+b`)
  expect(await page.evaluate(() => window.editor.getHTML())).toBe('<p><strong><em><s>abc</s></em></strong></p>')
})

test('the *text* input rule italicizes and typing continues plain', async ({ page }) => {
  await page.keyboard.type('say *hi* there')
  expect(await leaves(page)).toEqual([
    { text: 'say ', marks: [] },
    { text: 'hi', marks: [mark('italic')] },
    { text: ' there', marks: [] },
  ])
})

test('the _text_ input rule italicizes', async ({ page }) => {
  await page.keyboard.type('say _hi_')
  expect(await leaves(page)).toEqual([
    { text: 'say ', marks: [] },
    { text: 'hi', marks: [mark('italic')] },
  ])
})

test('the ~~text~~ input rule strikes', async ({ page }) => {
  await page.keyboard.type('so ~~gone~~ now')
  expect(await leaves(page)).toEqual([
    { text: 'so ', marks: [] },
    { text: 'gone', marks: [mark('strike')] },
    { text: ' now', marks: [] },
  ])
})

test('"* " at a line start is still the bullet list rule, and typing **x** does not italicize', async ({ page }) => {
  await page.keyboard.type('* item')
  expect(await page.evaluate(() => window.editor.getHTML())).toContain('<ul>')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('**x**')
  expect(await page.evaluate(() => window.editor.getHTML())).not.toContain('<em>')
  expect(await getText(page)).toContain('x')
})

test('Ctrl+Z after an input rule reverts the rule and keeps the typed text', async ({ page }) => {
  await page.keyboard.type('*hi*')
  expect(await leaves(page)).toEqual([{ text: 'hi', marks: [mark('italic')] }])
  await page.keyboard.press(`${MOD}+z`)
  expect(await leaves(page)).toEqual([{ text: '*hi*', marks: [] }])
})

test('the toolbar buttons toggle italic and strike on the selection and keep focus', async ({ page }) => {
  await page.keyboard.type('abcd')
  await selectLeft(page, 2)
  await page.getByTestId('italic').click()
  await page.getByTestId('strike').click()
  expect(await leaves(page)).toEqual([
    { text: 'ab', marks: [] },
    { text: 'cd', marks: [mark('italic'), mark('strike')] },
  ])
  await expect(page.getByTestId('italic')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('strike')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('editor')).toBeFocused()
  await page.getByTestId('italic').click()
  await page.getByTestId('strike').click()
  expect(await leaves(page)).toEqual([{ text: 'abcd', marks: [] }])
})

test('toggling at a caret applies to the next typed text', async ({ page }) => {
  await page.keyboard.type('a')
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.type('b')
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.type('c')
  expect(await leaves(page)).toEqual([
    { text: 'a', marks: [] },
    { text: 'b', marks: [mark('italic')] },
    { text: 'c', marks: [] },
  ])
})

test('pasted <i>, <em>, <del>, <s> and styled spans become the marks', async ({ page }) => {
  const html =
    '<p>a<i>b</i><em>c</em><del>d</del><s>e</s><span style="font-style:italic">f</span>' +
    '<span style="text-decoration:line-through">g</span><i style="font-style:normal">h</i></p>'
  await page.evaluate((html) => {
    const dt = new DataTransfer()
    dt.setData('text/html', html)
    dt.setData('text/plain', 'abcdefgh')
    window.editor.view!.root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, html)
  expect(await leaves(page)).toEqual([
    { text: 'a', marks: [] },
    { text: 'bc', marks: [mark('italic')] },
    { text: 'de', marks: [mark('strike')] },
    { text: 'f', marks: [mark('italic')] },
    { text: 'g', marks: [mark('strike')] },
    { text: 'h', marks: [] },
  ])
})

test('undo reverts a shortcut toggle', async ({ page }) => {
  await page.keyboard.type('abc')
  await selectLeft(page, 3)
  await page.keyboard.press(`${MOD}+i`)
  await page.keyboard.press(`${MOD}+z`)
  expect(await leaves(page)).toEqual([{ text: 'abc', marks: [] }])
  await expect(page.getByTestId('italic')).toHaveAttribute('aria-pressed', 'false')
})

test('the Marks story shows all three marks', async ({ page }) => {
  await page.getByTestId('story-marks').click()
  await expect(page.getByTestId('story-marks')).toHaveAttribute('aria-current', 'page')
  const editor = page.getByTestId('editor')
  await expect(editor.locator('strong').first()).toHaveText('bold')
  await expect(editor.locator('em').first()).toHaveText('italic')
  await expect(editor.locator('s').first()).toHaveText('struck')
  await expect(editor.locator('strong > em > s')).toHaveText('all three')
})
