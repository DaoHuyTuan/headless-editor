import { expect, test, type Page } from '@playwright/test'
import type { Node } from '@penline/core'
import { collectErrors, focusEnd, getDoc, openPlayground, openScenario, setCaret, syntheticCopy, syntheticPaste } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

/**
 * A compact outline of a node: `ul(…)`, `ol(…)`, `tl(…)` for lists (items separated by `, `), an item
 * as its blocks joined by a space (a task item prefixed `[x] ` / `[ ] `), a paragraph as its text.
 */
function outline(n: Node): string {
  if ('text' in n) return n.text
  const kids = (n.children ?? []).map(outline)
  switch (n.type) {
    case 'bulletList':
      return `ul(${kids.join(', ')})`
    case 'orderedList':
      return `ol(${kids.join(', ')})`
    case 'taskList':
      return `tl(${kids.join(', ')})`
    case 'listItem':
      return kids.join(' ')
    case 'taskItem':
      return `${n.data.checked ? '[x]' : '[ ]'} ${kids.join(' ')}`
    default:
      return kids.join('')
  }
}

/** The doc's top-level blocks, outlined and joined by ` | `. */
const doc = async (page: Page) => (await getDoc(page)).children.map(outline).join(' | ')

/** The `lists` story: [0] "Shopping:", [1] ul(Fruit ul(Apples, Pears), Bread), [2] ol(First, Second), [3] tl([x] Done, [ ] To do), [4] "After the lists.". */
const STORY = 'Shopping: | ul(Fruit ul(Apples, Pears), Bread) | ol(First, Second) | tl([x] Done, [ ] To do) | After the lists.'

async function openLists(page: Page): Promise<void> {
  await openScenario(page, 'lists')
  await expect.poll(() => doc(page)).toBe(STORY)
}

const editor = (page: Page) => page.getByTestId('editor')

test('the lists story renders ul, ol and a task list with checkboxes', async ({ page }) => {
  await openLists(page)
  await expect(editor(page).locator('ul:not([data-type=taskList]) > li')).toHaveCount(4)
  await expect(editor(page).locator('ol > li')).toHaveCount(2)
  await expect(editor(page).locator('ul[data-type=taskList] > li [data-penline-task-item]')).toHaveCount(2)
  await expect(editor(page).locator('[data-penline-task-item][data-checked]')).toHaveCount(1)
})

test('input rules create each list type; Enter adds items and Enter in an empty item leaves the list', async ({ page }) => {
  await openPlayground(page)
  await page.getByTestId('story-empty').click()
  await focusEnd(page)
  await page.keyboard.type('- a')
  await expect.poll(() => doc(page)).toBe('ul(a)')
  await page.keyboard.press('Enter')
  await page.keyboard.type('b')
  await expect.poll(() => doc(page)).toBe('ul(a, b)')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect.poll(() => doc(page)).toBe('ul(a, b) | ')
  await page.keyboard.type('3. x')
  await expect.poll(() => doc(page)).toBe('ul(a, b) | ol(x)')
  expect((await getDoc(page)).children[1]!.data).toEqual({ start: 3 })
  await expect(editor(page).locator('ol')).toHaveAttribute('start', '3')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('[ ] t')
  await expect.poll(() => doc(page)).toBe('ul(a, b) | ol(x) | tl([ ] t)')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('* y')
  await expect.poll(() => doc(page)).toBe('ul(a, b) | ol(x) | tl([ ] t) | ul(y)')
  await expect(editor(page)).toContainText('y')
})

test('one undo after an input rule restores the typed marker', async ({ page }) => {
  await openPlayground(page)
  await page.getByTestId('story-empty').click()
  await focusEnd(page)
  await page.keyboard.type('- ')
  await expect.poll(() => doc(page)).toBe('ul()')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => doc(page)).toBe('- ')
})

test('Enter splits an item at the caret; typing goes into the new item; undo restores it', async ({ page }) => {
  await openLists(page)
  await setCaret(page, [2, 1, 0, 0], 3)
  await page.keyboard.press('Enter')
  await expect.poll(() => doc(page)).toContain('ol(First, Sec, ond)')
  await page.keyboard.type('X')
  await expect.poll(() => doc(page)).toContain('ol(First, Sec, Xond)')
  await expect(editor(page).locator('ol > li')).toHaveCount(3)
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => doc(page)).toBe(STORY)
})

test('Tab nests an item, Shift+Tab lifts it; Tab on a first item keeps the focus in the editor', async ({ page }) => {
  await openLists(page)
  await setCaret(page, [1, 1, 0, 0], 2)
  await page.keyboard.press('Tab')
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(Apples, Pears, Bread))')
  await page.keyboard.press('Shift+Tab')
  await expect.poll(() => doc(page)).toBe(STORY)
  await page.keyboard.press('Shift+Tab')
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(Apples, Pears)) | Bread | ol(')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => doc(page)).toBe(STORY)
  await setCaret(page, [1, 0, 1, 0, 0, 0], 0)
  await page.keyboard.press('Tab')
  await expect.poll(() => doc(page)).toBe(STORY)
  expect(await page.evaluate(() => window.editor.view!.root.contains(document.activeElement))).toBe(true)
  // Typing still lands in the item.
  await page.keyboard.type('Z')
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(ZApples, Pears), Bread)')
})

test('Backspace at the start of an item outdents a nested one and unwraps a top-level one', async ({ page }) => {
  await openLists(page)
  await setCaret(page, [1, 0, 1, 1, 0, 0], 0)
  await page.keyboard.press('Backspace')
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(Apples), Pears, Bread)')
  await page.keyboard.press('Backspace')
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(Apples)) | Pears | ul(Bread)')
  // A third Backspace joins the paragraph into the last textblock of the list before it (the core's
  // join); the two lists, now adjacent, join too.
  await page.keyboard.press('Backspace')
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(ApplesPears), Bread)')
})

test('clicking a task checkbox toggles it without moving the selection; undo unchecks it', async ({ page }) => {
  await openLists(page)
  await setCaret(page, [0, 0], 3)
  const box = editor(page).locator('[data-penline-task-item]').nth(1).locator('input[type=checkbox]')
  await expect(box).not.toBeChecked()
  await box.click()
  await expect.poll(() => doc(page)).toContain('tl([x] Done, [x] To do)')
  await expect(box).toBeChecked()
  await expect(editor(page).locator('[data-penline-task-item][data-checked]')).toHaveCount(2)
  expect(await page.evaluate(() => window.editor.state.selection!.ranges[0])).toEqual({
    anchor: { path: [0, 0], offset: 3 },
    focus: { path: [0, 0], offset: 3 },
  })
  await page.getByTestId('undo').click()
  await expect.poll(() => doc(page)).toBe(STORY)
  await expect(box).not.toBeChecked()
})

test('pasting a nested list from outside HTML keeps its structure', async ({ page }) => {
  await openPlayground(page)
  await page.getByTestId('story-empty').click()
  await focusEnd(page)
  const prevented = await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<meta charset="utf-8"><ul><li>one<ul><li>two</li></ul></li><li>three</li></ul>')
    dt.setData('text/plain', 'one\ntwo\nthree')
    const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    window.editor.view!.root.dispatchEvent(e)
    return e.defaultPrevented
  })
  expect(prevented).toBe(true)
  await expect.poll(() => doc(page)).toBe('ul(one ul(two), three)')
  await expect(editor(page).locator('ul ul > li')).toHaveText('two')
})

test('copying two items and pasting them into another item adds them to that list', async ({ page }) => {
  await openLists(page)
  await page.evaluate(() => {
    const editor = window.editor
    const tr = editor.createTransaction()
    tr.setSelection({ ranges: [{ anchor: { path: [2, 0, 0, 0], offset: 0 }, focus: { path: [2, 1, 0, 0], offset: 6 } }], main: 0 })
    tr.setMeta('addToHistory', false)
    editor.dispatch(tr)
    editor.view!.focus()
  })
  expect((await syntheticCopy(page, 'copy')).prevented).toBe(true)
  await setCaret(page, [1, 1, 0, 0], 5)
  expect(await syntheticPaste(page)).toBe(true)
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(Apples, Pears), BreadFirst, Second) | ol(First, Second)')
  // The HTML flavor alone (as from another app) has no open depths: the copied `<ol>` is a whole list,
  // which goes into the item after its paragraph (the core's fitter).
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => doc(page)).toBe(STORY)
  await setCaret(page, [1, 1, 0, 0], 5)
  expect(await syntheticPaste(page, ['application/x-penline-fragment'])).toBe(true)
  await expect.poll(() => doc(page)).toContain('ul(Fruit ul(Apples, Pears), Bread ol(First, Second)) | ol(First, Second)')
})

for (const tag of ['ul', 'ol'] as const) {
  test(`pasting Google Docs-style nested <${tag}> (a list directly in a list) keeps the nesting`, async ({ page }) => {
    await openPlayground(page)
    await page.getByTestId('story-empty').click()
    await focusEnd(page)
    const html = `<meta charset="utf-8"><${tag}><li><p>one</p></li><${tag}><li><p>two</p></li></${tag}><li><p>three</p></li></${tag}>`
    const prevented = await page.evaluate((html) => {
      const dt = new DataTransfer()
      dt.setData('text/html', html)
      dt.setData('text/plain', 'one\ntwo\nthree')
      const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      window.editor.view!.root.dispatchEvent(e)
      return e.defaultPrevented
    }, html)
    expect(prevented).toBe(true)
    await expect.poll(() => doc(page)).toBe(`${tag}(one ${tag}(two), three)`)
    await expect(editor(page).locator(`${tag} ${tag} > li`)).toHaveText('two')
  })
}

test('Mod-Enter in a task item toggles its checkbox', async ({ page }) => {
  await openLists(page)
  await setCaret(page, [3, 1, 0, 0], 2)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect.poll(() => doc(page)).toContain('tl([x] Done, [x] To do)')
  const box = editor(page).locator('[data-penline-task-item]').nth(1).locator('input[type=checkbox]')
  await expect(box).toBeChecked()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect.poll(() => doc(page)).toBe(STORY)
  await expect(box).not.toBeChecked()
})
