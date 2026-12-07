import { createSelection, definePlugin, mainRange, type Doc, type ElementNode, type Node, type Path, type Selection } from '@penline/core'
import { createTestEditor, el, sel, stripIds, txt } from '@penline/core/testing'
import { bold } from '@penline/bold'
import { codeBlock } from '@penline/code-block'
import { paragraph } from '@penline/paragraph'
import { bulletList, listItem, orderedList, taskItem, taskList } from '../src/index'

export const p = (text = '', ...rest: Node[]): ElementNode => el('paragraph', txt(text), ...rest)
export const li = (...children: Node[]): ElementNode => el('listItem', ...children)
export const ul = (...items: ElementNode[]): ElementNode => el('bulletList', ...items)
export const ol = (start: number, ...items: ElementNode[]): ElementNode => el('orderedList', { start }, ...items)
export const tl = (...items: ElementNode[]): ElementNode => el('taskList', ...items)
export const ti = (checked: boolean, ...children: Node[]): ElementNode => el('taskItem', { checked }, ...children)
export const code = (text: string): ElementNode => el('codeBlock', { language: 'plaintext' }, txt(text))
export const quote = (...children: Node[]): ElementNode => el('quote', ...children)

export const caret = (path: Path, offset = 0): Selection => sel(path, offset)
export const carets = (...points: [Path, number][]): Selection =>
  createSelection(
    points.map(([path, offset]) => ({ anchor: { path, offset }, focus: { path, offset } })),
    0,
  )

export const lists = [bulletList, orderedList, taskList, listItem, taskItem] as const

/** A quote container (`block+`) for nesting lists in another container. */
export const quotePlugin = definePlugin({ name: 'quote', node: { kind: 'block', content: 'block+' } })

export function setup(content: Doc, selection?: Selection) {
  const ed = createTestEditor({ plugins: [paragraph, bold, codeBlock, quotePlugin, ...lists], doc: content, selection })
  const type = (s: string) => {
    for (const ch of s) ed.handleIntent({ inputType: 'insertText', data: ch, range: null })
  }
  const json = () => stripIds(ed.getJSON())
  const intent = (inputType: string) =>
    ed.handleIntent({ inputType, data: null, range: ed.state.selection && mainRange(ed.state.selection) })
  const paste = (data: Record<string, string>) => {
    const dataTransfer = { getData: (t: string) => data[t] ?? '' } as unknown as DataTransfer
    return ed.handleIntent({ inputType: 'insertFromPaste', data: null, range: ed.state.selection && mainRange(ed.state.selection), dataTransfer })
  }
  return { ed, type, json, intent, paste }
}

export const docOf = (...blocks: ElementNode[]): Doc => ({ type: 'doc', children: blocks })
export const shape = (d: Doc): unknown => stripIds(d)
