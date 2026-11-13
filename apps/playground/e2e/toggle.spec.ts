import { expect, test, type Page } from '@playwright/test'
import type { Node } from '@penline/core'
import { collectErrors, focusEnd, getDoc, getSelection, openPlayground, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

/** A compact picture of a node: `type(children)`, texts quoted, `[closed]` on a closed toggle. */
function show(node: Node): string {
  if ('text' in node) return JSON.stringify(node.text)
  const closed = node.type === 'toggle' && node.data.open === false ? '[closed]' : ''
  return `${node.type}${closed}(${(node.children ?? []).map(show).join(', ')})`
}
const shape = async (page: Page) => (await getDoc(page)).children.map(show)

const toggles = (page: Page) => page.locator('[data-testid=editor] [data-penline-toggle]')
const button = (page: Page, i = 0) => toggles(page).nth(i).getByRole('button')
const body = (page: Page, i = 0) => toggles(page).nth(i).locator('[data-penline-toggle-body]').first()

/** Dispatches a synthetic `paste` carrying `html` at the model caret. */
function pasteHTML(page: Page, html: string): Promise<boolean> {
  return page.evaluate((html) => {
    const dt = new DataTransfer()
    dt.setData('text/html', html)
    dt.setData('text/plain', 'plain')
    const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    window.editor.view!.root.dispatchEvent(e)
    return e.defaultPrevented
  }, html)
}

test('">> " makes a toggle; type the summary, Enter goes to the body; undo restores the typed text', async ({ page }) => {
  await openPlayground(page)
  await focusEnd(page)
  await page.keyboard.type('>> ')
  await expect.poll(() => shape(page)).toEqual(['toggle(toggleSummary(""), toggleBody(paragraph("")))'])
  await page.keyboard.type('Question')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Answer')
  await expect.poll(() => shape(page)).toEqual(['toggle(toggleSummary("Question"), toggleBody(paragraph("Answer")))'])
  await expect(toggles(page).locator('summary')).toHaveText('Question')
  await expect(body(page)).toHaveText('Answer')
  // Undo: the body text, the Enter, the summary text, then the rule (">> " stays typed).
  for (let i = 0; i < 6 && (await shape(page))[0] !== 'paragraph(">> ")'; i++) await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => shape(page)).toEqual(['paragraph(">> ")'])
})

test('clicking the button collapses and expands; the content stays in the doc; undo reopens', async ({ page }) => {
  await openScenario(page, 'toggle')
  await expect(body(page)).toBeVisible()
  await setCaret(page, [0, 1, 0, 0], 3)
  await button(page).click()
  await expect(body(page)).toBeHidden()
  await expect(button(page)).toHaveAttribute('aria-expanded', 'false')
  expect((await shape(page))[0]).toBe('toggle[closed](toggleSummary("What is a toggle?"), toggleBody(paragraph("A block whose body can be collapsed.")))')
  // The caret left the hidden body for the summary end; typing goes there.
  await expect.poll(() => getSelection(page)).toMatchObject({ anchor: { path: [0, 0, 0], offset: 17 } })
  await page.keyboard.type('!')
  await expect.poll(async () => (await shape(page))[0]).toMatch(/^toggle\[closed\]\(toggleSummary\("What is a toggle\?!"\)/)
  await button(page).click()
  await expect(body(page)).toBeVisible()
  await expect(body(page)).toHaveText('A block whose body can be collapsed.')
  // Undo the expand: closed again.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(body(page)).toBeHidden()
})

test('Enter at the end of a closed summary opens it and goes into the body', async ({ page }) => {
  await openScenario(page, 'toggle')
  await expect(body(page, 1)).toBeHidden()
  await setCaret(page, [1, 0, 0], 'Collapsed'.length)
  await page.keyboard.press('Enter')
  await expect(body(page, 1)).toBeVisible()
  await page.keyboard.type('new')
  await expect.poll(async () => (await shape(page))[1]).toBe(
    'toggle(toggleSummary("Collapsed"), toggleBody(paragraph("new"), paragraph("Hidden until opened.")))',
  )
})

test('Backspace at the start of the body goes to the summary; at the summary start it unwraps', async ({ page }) => {
  await openScenario(page, 'toggle')
  await setCaret(page, [0, 1, 0, 0], 0)
  await page.keyboard.press('Backspace')
  await expect.poll(() => getSelection(page)).toMatchObject({ anchor: { path: [0, 0, 0], offset: 17 } })
  await setCaret(page, [0, 0, 0], 0)
  await page.keyboard.press('Backspace')
  await expect.poll(() => shape(page)).toEqual([
    'paragraph("What is a toggle?")',
    'paragraph("A block whose body can be collapsed.")',
    'toggle[closed](toggleSummary("Collapsed"), toggleBody(paragraph("Hidden until opened.")))',
    'paragraph("after")',
  ])
  await page.keyboard.type('Q: ')
  await expect.poll(async () => (await shape(page))[0]).toBe('paragraph("Q: What is a toggle?")')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await shape(page))[0]).toBe(
    'toggle(toggleSummary("What is a toggle?"), toggleBody(paragraph("A block whose body can be collapsed.")))',
  )
})

test('Backspace after a closed toggle never reaches the hidden body', async ({ page }) => {
  await openScenario(page, 'toggle')
  await setCaret(page, [2, 0], 0)
  await page.keyboard.press('Backspace')
  await expect.poll(() => getSelection(page)).toMatchObject({ anchor: { path: [1, 0, 0], offset: 'Collapsed'.length } })
  expect((await shape(page))[1]).toBe('toggle[closed](toggleSummary("Collapsed"), toggleBody(paragraph("Hidden until opened.")))')
})

test('pasting <details> HTML from another app gives a toggle', async ({ page }) => {
  await openPlayground(page)
  await focusEnd(page)
  expect(await pasteHTML(page, '<details><summary>From elsewhere</summary><p>one</p><p>two</p></details>')).toBe(true)
  await expect.poll(() => shape(page)).toContain(
    'toggle[closed](toggleSummary("From elsewhere"), toggleBody(paragraph("one"), paragraph("two")))',
  )
  const index = (await shape(page)).findIndex((s) => s.startsWith('toggle'))
  await expect(body(page)).toBeHidden()
  await button(page).click()
  await expect(body(page)).toHaveText('onetwo')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await shape(page)).some((s) => s.startsWith('toggle'))).toBe(false)
  expect(index).toBeGreaterThanOrEqual(0)
})

test('pasting lines into a summary keeps the first there and opens the body for the rest', async ({ page }) => {
  await openScenario(page, 'toggle')
  await setCaret(page, [1, 0, 0], 'Collapsed'.length)
  expect(await pasteHTML(page, '<p>one</p><p>two</p>')).toBe(true)
  await expect.poll(async () => (await shape(page))[1]).toBe(
    'toggle(toggleSummary("Collapsedone"), toggleBody(paragraph("two"), paragraph("Hidden until opened.")))',
  )
  await expect(body(page, 1)).toBeVisible()
})

test('native <details> without node views: a summary click places the caret, never toggles the DOM alone', async ({ page }) => {
  await openPlayground(page, '/?nativeToggle=1#/toggle/basic')
  const details = page.locator('[data-testid=editor] details')
  await expect(details).toHaveCount(2)
  await expect(details.nth(1)).not.toHaveAttribute('open')
  await details.nth(1).locator('summary').click()
  await expect(details.nth(1)).not.toHaveAttribute('open')
  await expect.poll(async () => (await getSelection(page))?.anchor.path).toEqual([1, 0, 0])
  // The model drives it: a command opens the DOM too.
  await page.evaluate(() => window.editor.commands.toggleOpen([1]))
  await expect(details.nth(1)).toHaveAttribute('open', '')
  expect((await shape(page))[1]).toMatch(/^toggle\(/)
})

test('the toolbar button wraps the paragraph', async ({ page }) => {
  await openPlayground(page)
  await focusEnd(page)
  await page.keyboard.type('Title')
  await page.getByTestId('toggle').click()
  await expect.poll(() => shape(page)).toEqual(['toggle(toggleSummary("Title"), toggleBody(paragraph("")))'])
  await page.keyboard.type('!')
  await expect.poll(() => shape(page)).toEqual(['toggle(toggleSummary("Title!"), toggleBody(paragraph("")))'])
})
