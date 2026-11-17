import { expect, test, type Page } from '@playwright/test'
import type { ElementNode, TextNode } from '@penline/core'
import { collectErrors, getDoc, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

const popover = (page: Page) => page.locator('[data-penline-link-popover]')
const urlInput = (page: Page) => popover(page).getByRole('textbox')

/** The texts of block `block` as `text` or `[text](href)` strings. */
async function inline(page: Page, block = 0): Promise<string[]> {
  const doc = await getDoc(page)
  return ((doc.children[block] as ElementNode).children ?? []).map((n) => {
    const t = n as TextNode
    const link = t.marks.find((m) => m.type === 'link')
    return link ? `[${t.text}](${String(link.data.href)})` : t.text
  })
}

/** Selects `from`..`to` of the text at `path` through the editor API and focuses the editor. */
async function selectText(page: Page, path: number[], from: number, to: number): Promise<void> {
  await page.evaluate(
    ([path, from, to]) => {
      const editor = window.editor
      const tr = editor.createTransaction()
      tr.setSelection({ ranges: [{ anchor: { path, offset: from }, focus: { path, offset: to } }], main: 0 }).setMeta('addToHistory', false)
      editor.dispatch(tr)
      editor.view!.focus()
    },
    [path, from, to] as const,
  )
}

/** Dispatches a paste of `text` (plain text only) on the editor root. */
async function pastePlain(page: Page, text: string): Promise<void> {
  await page.evaluate((text) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', text)
    window.editor.view!.root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, text)
}

const SECOND = ['Select some words here and press Ctrl/Cmd+K.']

async function openLinks(page: Page): Promise<void> {
  await openScenario(page, 'link')
  await expect
    .poll(() => inline(page))
    .toEqual(['Read the ', '[documentation](https://example.com/docs)', ' or write to ', '[the team](mailto:team@example.com)', '.'])
  await expect.poll(() => inline(page, 1)).toEqual(SECOND)
}

test('Mod-k with a selection, a URL and Enter links it; undo removes the link', async ({ page }) => {
  await openLinks(page)
  // "some words"
  await selectText(page, [1, 0], 7, 17)
  await page.keyboard.press('ControlOrMeta+k')
  await expect(urlInput(page)).toBeFocused()
  await page.keyboard.type('https://penline.dev')
  await page.keyboard.press('Enter')
  await expect.poll(() => inline(page, 1)).toEqual(['Select ', '[some words](https://penline.dev)', ' here and press Ctrl/Cmd+K.'])
  await expect(page.locator('[data-testid=editor] a[href="https://penline.dev"]')).toHaveAttribute('rel', 'noopener noreferrer nofollow')
  // Focus is back in the editor: the shortcut undoes the link.
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => inline(page, 1)).toEqual(SECOND)
})

test('the toolbar Link button opens the same input', async ({ page }) => {
  await openLinks(page)
  await selectText(page, [1, 0], 0, 6)
  await page.getByTestId('link').click()
  await expect(urlInput(page)).toBeFocused()
  await page.keyboard.type('/start')
  await page.keyboard.press('Enter')
  await expect.poll(() => inline(page, 1)).toEqual(['[Select](/start)', ' some words here and press Ctrl/Cmd+K.'])
})

test('a caret in a link shows it; Edit changes the whole link, Remove unlinks it', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [0, 1], 4)
  await expect(popover(page).getByRole('link')).toHaveAttribute('href', 'https://example.com/docs')
  await popover(page).getByRole('button', { name: 'Edit' }).click()
  await expect(urlInput(page)).toHaveValue('https://example.com/docs')
  await urlInput(page).fill('https://example.com/guide')
  await page.keyboard.press('Enter')
  await expect.poll(() => inline(page)).toContain('[documentation](https://example.com/guide)')
  await expect(popover(page).getByRole('link')).toHaveAttribute('href', 'https://example.com/guide')
  await popover(page).getByRole('button', { name: 'Remove' }).click()
  await expect.poll(() => inline(page)).toEqual(['Read the documentation or write to ', '[the team](mailto:team@example.com)', '.'])
  await expect(popover(page)).toHaveCount(0)
})

test('a javascript: URL is rejected: the input stays, marked invalid, and the doc is unchanged', async ({ page }) => {
  await openLinks(page)
  await selectText(page, [1, 0], 7, 17)
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('javascript:alert(1)')
  await page.keyboard.press('Enter')
  await expect(popover(page)).toHaveAttribute('data-invalid', '')
  await expect(urlInput(page)).toHaveAttribute('aria-invalid', 'true')
  expect(await inline(page, 1)).toEqual(SECOND)
  await page.keyboard.press('Escape')
  await expect(popover(page)).toHaveCount(0)
  expect(await page.locator('[data-testid=editor] a[href^="javascript"]').count()).toBe(0)
})

test('typing at the end of a link does not extend it', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [0, 1], 13)
  await page.keyboard.type('!!')
  await expect.poll(() => inline(page)).toEqual([
    'Read the ',
    '[documentation](https://example.com/docs)',
    '!! or write to ',
    '[the team](mailto:team@example.com)',
    '.',
  ])
})

test('Mod-b at the end of a link, then typing: bold text after the link, not in it', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [0, 1], 13)
  await page.keyboard.press('ControlOrMeta+b')
  await page.keyboard.type('!!')
  await expect.poll(() => inline(page)).toEqual([
    'Read the ',
    '[documentation](https://example.com/docs)',
    '!!',
    ' or write to ',
    '[the team](mailto:team@example.com)',
    '.',
  ])
  const typed = ((await getDoc(page)).children[0] as ElementNode).children![2] as TextNode
  expect(typed.marks.map((m) => m.type)).toEqual(['bold'])
})

test('a plain-text paste at the end of a link does not extend it', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [0, 1], 13)
  await pastePlain(page, 'pasted')
  await expect.poll(() => inline(page)).toEqual([
    'Read the ',
    '[documentation](https://example.com/docs)',
    'pasted or write to ',
    '[the team](mailto:team@example.com)',
    '.',
  ])
})

test('a URL typed before a space becomes a link; undo keeps the text', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [1, 0], SECOND[0]!.length)
  await page.keyboard.type(' See https://example.org/a. ')
  await expect.poll(() => inline(page, 1)).toEqual([SECOND[0] + ' See ', '[https://example.org/a](https://example.org/a)', '. '])
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => inline(page, 1)).toEqual([SECOND[0] + ' See https://example.org/a. '])
})

test('a URL before Enter becomes a link and the paragraph splits', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [1, 0], SECOND[0]!.length)
  await page.keyboard.type(' www.example.org')
  await page.keyboard.press('Enter')
  await expect.poll(() => inline(page, 1)).toEqual([SECOND[0] + ' ', '[www.example.org](https://www.example.org)'])
  expect((await getDoc(page)).children).toHaveLength(4)
  // One undo reverts the split and the link together (history groups the typing with the Enter).
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await getDoc(page)).children.length).toBe(3)
  expect((await inline(page, 1)).some((s) => s.startsWith('['))).toBe(false)
})

test('pasted HTML keeps safe links and drops javascript: ones (their text kept)', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [1, 0], 0)
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<a href="javascript:alert(1)">bad</a> and <a href="https://ok.example/">good</a> ')
    dt.setData('text/plain', 'bad and good ')
    window.editor.view!.root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  // The pasted HTML's trailing space collapses away, as HTML whitespace does.
  await expect.poll(() => inline(page, 1)).toEqual(['bad and ', '[good](https://ok.example/)', SECOND[0]])
  expect(await page.locator('[data-testid=editor] a[href^="javascript"]').count()).toBe(0)
})

test('Backspace back to the end of a link, then typing, does not extend it', async ({ page }) => {
  await openLinks(page)
  // After "documentation " (offset 1 of " or write to ").
  await setCaret(page, [0, 2], 1)
  await page.keyboard.press('Backspace')
  await page.keyboard.type('X')
  await expect.poll(() => inline(page)).toEqual([
    'Read the ',
    '[documentation](https://example.com/docs)',
    'Xor write to ',
    '[the team](mailto:team@example.com)',
    '.',
  ])
})

test('typing at the start of a link at a block start does not extend it', async ({ page }) => {
  await openLinks(page)
  await setCaret(page, [2, 0], 0)
  await page.keyboard.type('A ')
  await expect.poll(() => inline(page, 2)).toEqual(['A ', '[Start](https://example.com/start)', ' of a block.'])
})

test('Mod-click on a link opens it in a new tab', async ({ page }) => {
  await page.context().route('https://example.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }))
  await openLinks(page)
  const url = page.url()
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    page.locator('[data-testid=editor] a', { hasText: 'documentation' }).click({ modifiers: ['ControlOrMeta'] }),
  ])
  await expect.poll(() => tab.url()).toBe('https://example.com/docs')
  expect(page.url()).toBe(url)
  await tab.close()
})

test('Escape in the URL input closes it and returns the focus to the editor', async ({ page }) => {
  await openLinks(page)
  await selectText(page, [1, 0], 7, 17)
  await page.keyboard.press('ControlOrMeta+k')
  await expect(urlInput(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(popover(page)).toHaveCount(0)
  await expect(page.getByTestId('editor')).toBeFocused()
  expect(await inline(page, 1)).toEqual(SECOND)
})

test('pasting a URL over a selection links it; a bare URL pasted at a caret is inserted linked', async ({ page }) => {
  await openLinks(page)
  await selectText(page, [1, 0], 7, 17)
  await pastePlain(page, 'https://example.net')
  await expect.poll(() => inline(page, 1)).toEqual(['Select ', '[some words](https://example.net)', ' here and press Ctrl/Cmd+K.'])
  await setCaret(page, [1, 0], 0)
  await pastePlain(page, 'https://a.example')
  await expect.poll(() => inline(page, 1)).toEqual([
    '[https://a.example](https://a.example)',
    'Select ',
    '[some words](https://example.net)',
    ' here and press Ctrl/Cmd+K.',
  ])
})

test('a click on a link does not navigate', async ({ page }) => {
  await openLinks(page)
  const url = page.url()
  await page.locator('[data-testid=editor] a', { hasText: 'documentation' }).click()
  await expect(popover(page).getByRole('link')).toHaveAttribute('href', 'https://example.com/docs')
  expect(page.url()).toBe(url)
})
