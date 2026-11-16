import { expect, test, type Page } from '@playwright/test'
import type { ElementNode } from '@penline/core'
import { collectErrors, focusEnd, getDoc, getSelection, openScenario, setCaret, syntheticCopy } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

const popup = (page: Page) => page.locator('[data-penline-tag-suggestion]')
const options = (page: Page) => popup(page).getByRole('option')
const chips = (page: Page) => page.locator('[data-testid=editor] [data-penline-tag]')

/** The children of a block, as `text` / `#label` strings (tags) for compact assertions. */
async function inline(page: Page, block = 0): Promise<string[]> {
  const doc = await getDoc(page)
  const kids = (doc.children[block] as ElementNode).children ?? []
  return kids.map((n) => ('text' in n ? n.text : `[#${String((n as ElementNode).data.label)}]`))
}

const STORY = ['Filed as ', '[#bug]', ' and ', '[#docs]', ' today']

/** The `tags` story: "Filed as " #bug " and " #docs " today" in one paragraph (children 0..4). */
async function openTags(page: Page): Promise<void> {
  await openScenario(page, 'tags')
  await expect.poll(() => inline(page)).toEqual(STORY)
}

test('type #d, filter with o, ArrowDown, Enter inserts the second match plus a space', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' #d')
  await expect(options(page)).toHaveText(['#design', '#docs', '#done', 'Create #d'])
  await page.keyboard.type('o')
  await expect(options(page)).toHaveText(['#docs', '#done', 'Create #do'])
  await expect(options(page).first()).toHaveAttribute('data-selected', '')
  await page.keyboard.press('ArrowDown')
  await expect(options(page).nth(1)).toHaveAttribute('data-selected', '')
  await page.keyboard.press('Enter')
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today ', '[#done]', ' '])
  const block = (await getDoc(page)).children[0] as ElementNode
  expect(block.children![5]).toMatchObject({ type: 'tag', data: { id: 't-done', label: 'done', color: 'green' } })
  await expect(chips(page).last()).toHaveText('#done')
  await expect(chips(page).last()).toHaveAttribute('data-color', 'green')
  // The DOM caret is after the space: typing continues there.
  await page.keyboard.type('ok')
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today ', '[#done]', ' ok'])
})

test('Tab accepts the highlighted tag', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' #ide')
  await expect(options(page)).toHaveText(['#idea', 'Create #ide'])
  await page.keyboard.press('Tab')
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today ', '[#idea]', ' '])
  // A CSS color (not a palette name) reaches the view as a custom property.
  await expect(chips(page).last()).toHaveAttribute('style', /--penline-tag-color:\s*#0e7490/)
})

test('clicking an item inserts it and keeps the focus in the editor', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' #bu')
  await expect(options(page)).toHaveText(['#bug', '#build', 'Create #bu'])
  await options(page).nth(1).click()
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today ', '[#build]', ' '])
  await page.keyboard.type('x')
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today ', '[#build]', ' x'])
})

test('"Create #query" inserts a label-only tag and offers it afterwards', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' #urgent')
  await expect(options(page)).toHaveText(['Create #urgent'])
  await expect(options(page).first()).toHaveAttribute('data-create', '')
  // Alone, the create entry is not highlighted: ArrowDown highlights it, then Enter creates.
  await expect(options(page).first()).not.toHaveAttribute('data-selected', '')
  await page.keyboard.press('ArrowDown')
  await expect(options(page).first()).toHaveAttribute('data-selected', '')
  await page.keyboard.press('Enter')
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today ', '[#urgent]', ' '])
  const block = (await getDoc(page)).children[0] as ElementNode
  expect(block.children![5]).toMatchObject({ type: 'tag', data: { label: 'urgent' } })
  expect((block.children![5] as ElementNode).data).toEqual({ label: 'urgent' })
  expect(await page.evaluate(() => window.createdTags)).toEqual(['urgent'])
  // The playground's onCreate remembers it: a later search offers it as an item.
  await page.keyboard.type('#urg')
  await expect(options(page)).toHaveText(['#urgent', 'Create #urg'])
  await page.keyboard.press('Escape')
  await expect(popup(page)).toHaveCount(0)
})

test('#42 then Enter makes a new line, not a tag', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' #42')
  await expect(options(page)).toHaveText(['Create #42'])
  await page.keyboard.press('Enter')
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(async () => (await getDoc(page)).children.length).toBe(2)
  expect(await inline(page)).toEqual([...STORY.slice(0, 4), ' today #42'])
  expect(await page.evaluate(() => window.createdTags ?? [])).toEqual([])
  await page.keyboard.type('next')
  expect(await inline(page, 1)).toEqual(['next'])
})

test('# alone then Enter makes a new line even with the list open', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' issue #')
  await expect(options(page).first()).toHaveText('#bug')
  await page.keyboard.press('Enter')
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(async () => (await getDoc(page)).children.length).toBe(2)
  expect(await inline(page)).toEqual([...STORY.slice(0, 4), ' today issue #'])
})

test('#bu, ArrowDown, Enter inserts the second item', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' #bu')
  await expect(options(page)).toHaveText(['#bug', '#build', 'Create #bu'])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today ', '[#build]', ' '])
})

test('Backspace right after a tag removes it whole; undo restores it', async ({ page }) => {
  await openTags(page)
  await setCaret(page, [0, 2], 0)
  await page.keyboard.press('Backspace')
  await expect.poll(() => inline(page)).toEqual(['Filed as  and ', '[#docs]', ' today'])
  await expect(chips(page)).toHaveText(['#docs'])
  expect(await getSelection(page)).toMatchObject({ focus: { path: [0, 0], offset: 9 } })
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => inline(page)).toEqual(STORY)
  await expect(chips(page)).toHaveText(['#bug', '#docs'])
})

test('copying as text gives #label', async ({ page }) => {
  await openTags(page)
  await page.evaluate(() => {
    const editor = window.editor
    const tr = editor.createTransaction()
    tr.setSelection({ ranges: [{ anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 4], offset: 6 } }], main: 0 })
    tr.setMeta('addToHistory', false)
    editor.dispatch(tr)
    editor.view!.focus()
  })
  const { prevented } = await syntheticCopy(page, 'copy')
  expect(prevented).toBe(true)
  const flavors = await page.evaluate(() => {
    const dt = (window as unknown as { __penlineClipboard: DataTransfer }).__penlineClipboard
    return { text: dt.getData('text/plain'), html: dt.getData('text/html') }
  })
  expect(flavors.text).toBe('Filed as #bug and #docs today')
  expect(flavors.html).toContain('<span data-penline-tag="" data-id="t-bug" data-color="red">#bug</span>')
})

test('pasting HTML with a tag span inserts a tag; undo removes it', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.type(' ')
  const prevented = await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<meta charset="utf-8"><p>see <span data-penline-tag data-color="pink">#later</span> ok</p>')
    dt.setData('text/plain', 'see #later ok')
    const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    window.editor.view!.root.dispatchEvent(e)
    return e.defaultPrevented
  })
  expect(prevented).toBe(true)
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today see ', '[#later]', ' ok'])
  const block = (await getDoc(page)).children[0] as ElementNode
  expect((block.children![5] as ElementNode).data).toEqual({ label: 'later', color: 'pink' })
  await expect(chips(page).last()).toHaveText('#later')
  // Undo takes the paste out (the typed space is its own step).
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => inline(page)).toEqual([...STORY.slice(0, 4), ' today '])
  await expect(chips(page)).toHaveText(['#bug', '#docs'])
})

test('# at the start of a line followed by a space is plain text (no heading rule)', async ({ page }) => {
  await openTags(page)
  await focusEnd(page)
  await page.keyboard.press('Enter')
  await page.keyboard.type('#')
  await expect(popup(page)).toHaveCount(1)
  await page.keyboard.type(' Title')
  await expect(popup(page)).toHaveCount(0)
  const doc = await getDoc(page)
  expect(doc.children[1]).toMatchObject({ type: 'paragraph' })
  expect(await inline(page, 1)).toEqual(['# Title'])
})
