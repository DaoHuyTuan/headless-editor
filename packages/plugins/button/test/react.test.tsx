// @vitest-environment happy-dom
import { StrictMode, type ComponentType } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nodeSelection, type Editor, type NodeViewPropsOf } from '@penline/core'
import { doc, el, sel, txt } from '@penline/core/testing'
import { paragraph } from '@penline/paragraph'
import { EditorContent, useEditor } from '@penline/react'
import { button, type ButtonData } from '../src/index'
import { Button, ButtonView, useButtonContext, type ButtonPartProps } from '../src/react'

const plugins = [paragraph, button] as const
type TestEditor = Editor<typeof plugins>
type View = ComponentType<NodeViewPropsOf<typeof button>>

function Harness({
  onEditor,
  data,
  view,
  onAction,
}: {
  onEditor: (e: TestEditor) => void
  data?: Partial<ButtonData>
  view: View
  onAction?: (d: ButtonData) => void
}) {
  const editor = useEditor({
    plugins,
    content: doc(el('paragraph', txt('ab')), el('button', { label: 'Go', href: 'https://x.test/a', ...data }), el('paragraph', txt('cd'))),
    selection: sel([0, 0], 1),
    nodeViews: { button: view },
    pluginOptions: { button: { onAction } },
  })
  onEditor(editor)
  return <EditorContent editor={editor} data-testid="content" />
}

let errors: ReturnType<typeof vi.spyOn>
let warns: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errors = vi.spyOn(console, 'error')
  warns = vi.spyOn(console, 'warn')
})
afterEach(() => {
  cleanup()
  const errorCalls = [...errors.mock.calls]
  const warnCalls = [...warns.mock.calls]
  vi.restoreAllMocks()
  expect(errorCalls).toEqual([])
  expect(warnCalls).toEqual([])
})

const dataOf = (e: TestEditor) => (e.state.doc.children[1] as unknown as { data: ButtonData }).data

function setup(data?: Partial<ButtonData>, view: View = ButtonView, onAction?: (d: ButtonData) => void) {
  let editor!: TestEditor
  const utils = render(
    <StrictMode>
      <Harness onEditor={(e) => (editor = e)} data={data} view={view} onAction={onAction} />
    </StrictMode>,
  )
  const root = utils.getByTestId('content')
  const select = () =>
    act(() => {
      const tr = editor.createTransaction()
      tr.setSelection(nodeSelection(tr.doc, editor.registry, [1]))
      editor.dispatch(tr)
    })
  return {
    editor: () => editor,
    root,
    select,
    view: () => root.querySelector('[data-penline-button-view]') as HTMLElement,
    control: () => root.querySelector('[data-penline-button-view] [data-penline-button]') as HTMLElement,
    editorBox: () => root.querySelector('[data-penline-button-editor]') as HTMLElement | null,
    label: () => root.querySelector('input[aria-label="Button label"]') as HTMLInputElement,
    href: () => root.querySelector('input[aria-label="Button link"]') as HTMLInputElement,
    variant: () => root.querySelector('select') as HTMLSelectElement,
  }
}

describe('ButtonView', () => {
  it('renders <a role=button> with an href and the variant', () => {
    const t = setup({ variant: 'secondary' })
    expect(t.control().tagName).toBe('A')
    expect(t.control().getAttribute('role')).toBe('button')
    expect(t.control().getAttribute('href')).toBe('https://x.test/a')
    expect(t.control().getAttribute('data-variant')).toBe('secondary')
    expect(t.control().textContent).toBe('Go')
  })

  it('renders <button type=button> without an href, variant defaults to primary', () => {
    const t = setup({ href: undefined })
    expect(t.control().tagName).toBe('BUTTON')
    expect(t.control().getAttribute('type')).toBe('button')
    expect(t.control().getAttribute('data-variant')).toBe('primary')
  })

  it('shows the inline editor only while node-selected; data-selected follows', () => {
    const t = setup()
    expect(t.editorBox()).toBeNull()
    expect(t.view().hasAttribute('data-selected')).toBe(false)
    t.select()
    expect(t.view().getAttribute('data-selected')).toBe('')
    expect(t.editorBox()).not.toBeNull()
    expect(t.label().value).toBe('Go')
    expect(t.href().value).toBe('https://x.test/a')
    expect(t.variant().value).toBe('primary')
    expect(t.label().hasAttribute('data-editor-ignore')).toBe(true)
  })

  it('commits the label on blur as one undo step', () => {
    const t = setup()
    t.select()
    const before = t.editor().state
    fireEvent.change(t.label(), { target: { value: 'Stop' } })
    expect(t.editor().state).toBe(before)
    fireEvent.blur(t.label())
    expect(dataOf(t.editor()).label).toBe('Stop')
    expect(t.control().textContent).toBe('Stop')
    act(() => {
      t.editor().commands.undo()
    })
    expect(dataOf(t.editor()).label).toBe('Go')
  })

  it('commits the label on Enter once; Escape reverts without a tr', () => {
    const t = setup()
    t.select()
    const spy = vi.fn()
    t.editor().on('transaction', spy)
    fireEvent.change(t.label(), { target: { value: 'Stop' } })
    fireEvent.keyDown(t.label(), { key: 'Enter' })
    fireEvent.blur(t.label())
    expect(dataOf(t.editor()).label).toBe('Stop')
    expect(spy).toHaveBeenCalledTimes(1)
    const before = t.editor().state
    t.label().focus()
    fireEvent.change(t.label(), { target: { value: 'Other' } })
    fireEvent.keyDown(t.label(), { key: 'Escape' })
    expect(t.label().value).toBe('Stop')
    expect(t.editor().state).toBe(before)
  })

  it('an empty href clears it; an unsafe href is refused and the draft reverts', () => {
    const t = setup()
    t.select()
    fireEvent.change(t.href(), { target: { value: 'javascript:alert(1)' } })
    fireEvent.blur(t.href())
    expect(dataOf(t.editor()).href).toBe('https://x.test/a')
    expect(t.href().value).toBe('https://x.test/a')
    fireEvent.change(t.href(), { target: { value: '' } })
    fireEvent.blur(t.href())
    expect(dataOf(t.editor())).toEqual({ label: 'Go' })
    expect(t.control().tagName).toBe('BUTTON')
  })

  it('the variant select commits at once', () => {
    const t = setup()
    t.select()
    fireEvent.change(t.variant(), { target: { value: 'secondary' } })
    expect(dataOf(t.editor()).variant).toBe('secondary')
    expect(t.control().getAttribute('data-variant')).toBe('secondary')
  })

  it('a click never navigates and calls onAction with the data when given', () => {
    const onAction = vi.fn()
    const t = setup(undefined, ButtonView, onAction)
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
    t.control().dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(onAction).toHaveBeenCalledWith({ label: 'Go', href: 'https://x.test/a' })
  })

  it('a middle click (auxclick) never navigates either', () => {
    const t = setup()
    const ev = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
    t.control().dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('a click without onAction never navigates either', () => {
    const none = setup()
    const ev2 = new MouseEvent('click', { bubbles: true, cancelable: true })
    none.control().dispatchEvent(ev2)
    expect(ev2.defaultPrevented).toBe(true)
  })
})

describe('customization', () => {
  it('classNames class the root and the parts', () => {
    const t = setup(undefined, (props) => (
      <ButtonView {...props} classNames={{ root: 'r', button: 'b', editor: 'e', labelInput: 'l', hrefInput: 'h', variantSelect: 'v' }} />
    ))
    t.select()
    expect(t.view().className).toBe('r')
    expect(t.control().className).toBe('b')
    expect(t.editorBox()!.className).toBe('e')
    expect(t.label().className).toBe('l')
    expect(t.href().className).toBe('h')
    expect(t.variant().className).toBe('v')
  })

  it('parts: false hides a part, a replacement part reads the context', () => {
    function Custom({ className }: ButtonPartProps) {
      const { label } = useButtonContext()
      return <span className={className} data-testid="custom">{label}!</span>
    }
    const t = setup(undefined, (props) => <ButtonView {...props} parts={{ hrefInput: false, button: Custom }} />)
    t.select()
    expect(t.href()).toBeNull()
    expect(t.root.querySelector('[data-testid=custom]')!.textContent).toBe('Go!')
  })

  it('Button parts outside Root throw', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Button.Button />)).toThrow(/inside <Button.Root>/)
    spy.mockRestore()
  })
})
