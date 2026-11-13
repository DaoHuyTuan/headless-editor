import { expect, test, type Page } from '@playwright/test'
import type { ElementNode, Node, Path } from '@penline/core'
import { collectErrors, getDoc, getSelection, openScenario, setCaret } from './helpers'

let errors: string[]

test.beforeEach(({ page }) => {
  errors = collectErrors(page)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

/**
 * The `table` story: [0] "Before the table.", [1] a table (Name | Role header row, Ada | Engineer,
 * Linus | Maintainer), [2] "After the table.".
 */
const textOf = (n: Node): string => ('text' in n ? n.text : (n.children ?? []).map(textOf).join(''))

/** The table at top-level `index`: per row, the cell types and their texts (blocks joined by `|`). */
async function grid(page: Page, index = 1): Promise<string[][]> {
  const t = (await getDoc(page)).children[index] as ElementNode
  expect(t.type).toBe('table')
  return t.children!.map((r) =>
    (r as ElementNode).children!.map((c) => {
      const cell = c as ElementNode
      const tag = cell.type === 'tableHeader' ? 'th' : 'td'
      return `${tag}:${cell.children!.map(textOf).join('|')}`
    }),
  )
}

const cellText = (row: number, col: number): Path => [1, row, col, 0, 0]
const editor = (page: Page) => page.getByTestId('editor')

async function openTable(page: Page): Promise<void> {
  await openScenario(page, 'table')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer'],
  ])
}

/** Runs a table command through the editor API (the playground has no buttons for them). */
function command(page: Page, name: string): Promise<boolean> {
  return page.evaluate((name) => {
    const commands = window.editor.commands as unknown as Record<string, () => boolean>
    const ok = commands[name]!()
    window.editor.view!.focus()
    return ok
  }, name)
}

/** Selects from `anchor` to `focus` through the editor API and focuses the editor. */
async function select(page: Page, anchor: [Path, number], focus: [Path, number]): Promise<void> {
  await page.evaluate(
    ([anchor, focus]) => {
      const tr = window.editor.createTransaction()
      tr.setSelection({
        ranges: [{ anchor: { path: anchor[0], offset: anchor[1] }, focus: { path: focus[0], offset: focus[1] } }],
        main: 0,
      })
      tr.setMeta('addToHistory', false)
      window.editor.dispatch(tr)
      window.editor.view!.focus()
    },
    [anchor, focus] as const,
  )
}

test('renders valid table DOM: table > tbody > tr > th/td > p, editable', async ({ page }) => {
  await openTable(page)
  await expect(editor(page).locator('table > tbody > tr')).toHaveCount(3)
  await expect(editor(page).locator('table > tbody > tr > th > p')).toHaveText(['Name', 'Role'])
  await expect(editor(page).locator('table > tbody > tr > td > p')).toHaveText(['Ada', 'Engineer', 'Linus', 'Maintainer'])
  // Nothing in the table opts out of editing: it inherits the root's contenteditable.
  expect(await editor(page).locator('table [contenteditable]').count()).toBe(0)
})

test('typing in a cell through real input, after a click and after a caret set by the API', async ({ page }) => {
  await openTable(page)
  await editor(page).locator('td', { hasText: 'Engineer' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' II')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada', 'td:Engineer II'],
    ['td:Linus', 'td:Maintainer'],
  ])
  await setCaret(page, cellText(0, 0), 4)
  await page.keyboard.type('s')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('!')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name!', 'th:Role'],
    ['td:Ada', 'td:Engineer II'],
    ['td:Linus', 'td:Maintainer'],
  ])
  await expect(editor(page).locator('th').first()).toHaveText('Name!')
})

test('Enter splits the paragraph inside the cell; Backspace at a cell start does nothing', async ({ page }) => {
  await openTable(page)
  await setCaret(page, cellText(1, 0), 3)
  await page.keyboard.press('Enter')
  await page.keyboard.type('x')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada|x', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer'],
  ])
  await expect(editor(page).locator('tr').nth(1).locator('td').first().locator('p')).toHaveText(['Ada', 'x'])
  await setCaret(page, cellText(1, 1), 0)
  await page.keyboard.press('Backspace')
  await page.keyboard.type('y')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada|x', 'td:yEngineer'],
    ['td:Linus', 'td:Maintainer'],
  ])
})

test('Tab and Shift+Tab move between cells; typing replaces the selected cell content', async ({ page }) => {
  await openTable(page)
  await setCaret(page, cellText(1, 0), 1)
  await page.keyboard.press('Tab')
  await expect.poll(() => getSelection(page)).toEqual({
    anchor: { path: cellText(1, 1), offset: 0 },
    focus: { path: cellText(1, 1), offset: 8 },
  })
  await page.keyboard.press('Tab')
  await expect.poll(() => getSelection(page)).toMatchObject({ anchor: { path: cellText(2, 0) } })
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect.poll(() => getSelection(page)).toEqual({
    anchor: { path: cellText(1, 0), offset: 0 },
    focus: { path: cellText(1, 0), offset: 3 },
  })
  await page.keyboard.type('Grace')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Grace', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer'],
  ])
  // Focus stays in the editor (Tab never moves it to the next focusable element).
  expect(await page.evaluate(() => window.editor.view!.root === document.activeElement)).toBe(true)
})

test('Tab in the last cell adds a row and goes into it; undo removes it', async ({ page }) => {
  await openTable(page)
  await setCaret(page, cellText(2, 1), 10)
  await page.keyboard.press('Tab')
  await page.keyboard.type('Bob')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer'],
    ['td:Bob', 'td:'],
  ])
  await expect(editor(page).locator('table > tbody > tr')).toHaveCount(4)
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer'],
  ])
  await expect(editor(page).locator('table > tbody > tr')).toHaveCount(3)
})

test('add and delete rows and columns; undo restores the table', async ({ page }) => {
  await openTable(page)
  await setCaret(page, cellText(1, 0), 0)
  expect(await command(page, 'addRowAfter')).toBe(true)
  expect(await command(page, 'addColumnBefore')).toBe(true)
  await expect.poll(() => grid(page)).toEqual([
    ['th:', 'th:Name', 'th:Role'],
    ['td:', 'td:Ada', 'td:Engineer'],
    ['td:', 'td:', 'td:'],
    ['td:', 'td:Linus', 'td:Maintainer'],
  ])
  await expect(editor(page).locator('table > tbody > tr:nth-child(3) > td')).toHaveCount(3)
  // The caret kept its text (Ada, now in column 1): delete that row and that column.
  expect(await command(page, 'deleteRow')).toBe(true)
  await setCaret(page, cellText(0, 2), 0)
  expect(await command(page, 'deleteColumn')).toBe(true)
  await expect.poll(() => grid(page)).toEqual([
    ['th:', 'th:Name'],
    ['td:', 'td:'],
    ['td:', 'td:Linus'],
  ])
  for (let i = 0; i < 4; i++) await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer'],
  ])
})

test('insert a table from the toolbar and type in it', async ({ page }) => {
  await openTable(page)
  await setCaret(page, [2, 0], 16)
  await page.getByTestId('table').click()
  await page.keyboard.type('H1')
  await page.keyboard.press('Tab')
  await page.keyboard.type('H2')
  await page.keyboard.press('Tab')
  await page.keyboard.type('v')
  await expect.poll(() => grid(page, 3)).toEqual([
    ['th:H1', 'th:H2'],
    ['td:v', 'td:'],
  ])
  await expect(editor(page).locator('table')).toHaveCount(2)
})

test('paste an HTML table from outside', async ({ page }) => {
  await openTable(page)
  await setCaret(page, [2, 0], 16)
  // A table as Google Docs puts it on the clipboard.
  const html =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><div dir="ltr"><table style="border:none">' +
    '<colgroup><col width="100"><col width="100"></colgroup><tbody><tr><td><p dir="ltr"><span style="font-weight:700">x1</span></p></td>' +
    '<td><p dir="ltr"><span>x2</span></p></td></tr><tr><td><p><span>y1</span></p></td></tr></tbody></table></div></b>'
  const handled = await page.evaluate((html) => {
    const dt = new DataTransfer()
    dt.setData('text/html', html)
    dt.setData('text/plain', 'x1\tx2\ny1')
    const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    window.editor.view!.root.dispatchEvent(e)
    return e.defaultPrevented
  }, html)
  expect(handled).toBe(true)
  const doc = await getDoc(page)
  const index = doc.children.findIndex((b, i) => i > 1 && b.type === 'table')
  expect(index).toBeGreaterThan(1)
  await expect.poll(() => grid(page, index)).toEqual([
    ['td:x1', 'td:x2'],
    ['td:y1', 'td:'],
  ])
  await expect(editor(page).locator('table')).toHaveCount(2)
  await expect(editor(page).locator('table').nth(1).locator('td strong')).toHaveText('x1')
})

test('paste an HTML table from the system clipboard (Chromium)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are Chromium-only in this suite')
  await openTable(page)
  await setCaret(page, [2, 0], 16)
  await page.evaluate(async () => {
    const html = '<table><caption>Cap</caption><thead><tr><th>h</th><th>i</th></tr></thead><tr><td>p1</td><td>p2</td></tr></table>'
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob(['p1\tp2'], { type: 'text/plain' }),
      }),
    ])
  })
  await page.keyboard.press('ControlOrMeta+v')
  await expect(editor(page).locator('table')).toHaveCount(2)
  const doc = await getDoc(page)
  const index = doc.children.findIndex((b, i) => i > 1 && b.type === 'table')
  await expect.poll(() => grid(page, index)).toEqual([
    ['th:h', 'th:i'],
    ['td:p1', 'td:p2'],
  ])
  // The caption is a paragraph just before the table, not a row.
  expect(textOf(doc.children[index - 1]!)).toBe('Cap')
})

test('a range delete across cells empties the covered text and keeps the cells', async ({ page }) => {
  await openTable(page)
  await select(page, [cellText(1, 0), 1], [cellText(2, 0), 2])
  await page.keyboard.press('Backspace')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:A', 'td:'],
    ['td:nus', 'td:Maintainer'],
  ])
  await expect(editor(page).locator('table > tbody > tr > td')).toHaveCount(4)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer'],
  ])
})

test('Backspace after a table: an empty paragraph goes, the caret lands in the last cell', async ({ page }) => {
  await openTable(page)
  // Empty the paragraph after the table, then Backspace at its start.
  await select(page, [[2, 0], 0], [[2, 0], 16])
  await page.keyboard.press('Backspace')
  await expect.poll(async () => textOf((await getDoc(page)).children[2]!)).toBe('')
  await page.keyboard.press('Backspace')
  await expect.poll(async () => (await getDoc(page)).children.map((b) => b.type)).toEqual(['paragraph', 'table'])
  await page.keyboard.type('!')
  await expect.poll(() => grid(page)).toEqual([
    ['th:Name', 'th:Role'],
    ['td:Ada', 'td:Engineer'],
    ['td:Linus', 'td:Maintainer!'],
  ])
})
