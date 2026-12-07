// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Doc, Editor, Selection } from '@penline/core'
import { doc, el, sel, stripIds, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { lists } from '../src/index'
import { TaskItemView, taskItemView, type TaskItemViewProps } from '../src/react'

let errors: ReturnType<typeof vi.spyOn>
let warns: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
  warns = vi.spyOn(console, 'warn')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
})

const plugins = [paragraph, ...lists] as const
type TestEditor = Editor<typeof plugins>

const task = (checked: boolean, text: string) => el('taskItem', { checked }, el('paragraph', txt(text)))

function setup(
  content: Doc = doc(el('taskList', task(false, 'a'), task(true, 'b'))),
  selection: Selection = sel([0, 0, 0, 0], 1),
  view: typeof taskItemView = taskItemView,
) {
  let editor!: TestEditor
  function Harness() {
    const e = useEditor({ plugins, content, selection, nodeViews: { taskItem: view } })
    editor = e
    return <EditorContent editor={e} data-testid="content" />
  }
  const utils = render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  const root = utils.getByTestId('content')
  return { editor: () => editor, root, items: () => [...root.querySelectorAll('[data-penline-task-item]')] as HTMLElement[] }
}

describe('TaskItemView', () => {
  it('renders li > root with a non-editable checkbox and the editable content', () => {
    const t = setup()
    const ul = t.root.querySelector('ul[data-type="taskList"]')!
    expect(ul).not.toBeNull()
    const [a, b] = t.items()
    expect(a!.parentElement!.tagName).toBe('LI')
    expect(a!.parentElement!.parentElement).toBe(ul)
    expect(a!.hasAttribute('data-checked')).toBe(false)
    expect(b!.hasAttribute('data-checked')).toBe(true)
    const box = a!.querySelector('input[type=checkbox]') as HTMLInputElement
    expect(box.hasAttribute('data-editor-ignore')).toBe(true)
    expect(box.checked).toBe(false)
    expect(box.closest('[contenteditable="false"]')).not.toBeNull()
    const content = a!.querySelector('[data-penline-content]') as HTMLElement
    expect(content.textContent).toBe('a')
    for (let n = content.parentElement; n && n !== t.root; n = n.parentElement)
      expect(n.getAttribute('contenteditable')).not.toBe('false')
    expect(warns).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })

  it('clicking the checkbox toggles checked through the command and keeps the selection', () => {
    const t = setup()
    const before = t.editor().state.selection
    const box = t.items()[0]!.querySelector('input[type=checkbox]') as HTMLInputElement
    act(() => {
      fireEvent.click(box)
    })
    expect(stripIds(t.editor().getJSON())).toEqual(stripIds(doc(el('taskList', task(true, 'a'), task(true, 'b')))))
    expect(t.editor().state.selection).toEqual(before)
    expect(t.items()[0]!.hasAttribute('data-checked')).toBe(true)
    expect((t.items()[0]!.querySelector('input[type=checkbox]') as HTMLInputElement).checked).toBe(true)
    // One undo step.
    act(() => {
      t.editor().commands.undo()
    })
    expect(t.items()[0]!.hasAttribute('data-checked')).toBe(false)
  })

  it('classNames and parts customize the view', () => {
    function Custom(props: TaskItemViewProps) {
      return <TaskItemView {...props} classNames={{ root: 'task', checkbox: 'box', content: 'body' }} />
    }
    const t = setup(undefined, undefined, { component: Custom, as: 'li' })
    const [a] = t.items()
    expect(a!.className).toBe('task')
    expect(a!.querySelector('input')!.className).toBe('box')
    expect(a!.querySelector('.body [data-penline-content]')).not.toBeNull()
  })
})
