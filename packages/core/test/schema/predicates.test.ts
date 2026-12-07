import { describe, expect, it } from 'vitest'
import type { ElementNode, Node } from '../../src/model/types'
import { definePlugin } from '../../src/plugin/define'
import { Registry } from '../../src/plugin/registry'
import {
  blockAncestorOfType,
  blockAt,
  blockPathOf,
  childrenAt,
  isBlock,
  isContainer,
  stub,
  typeAt,
} from '../../src/schema/predicates'
import { acceptsAppended, isValidDoc, validAt, validContent, validNode } from '../../src/schema/validate'
import { doc, el, txt } from '../../src/testing/index'
import { nested } from '../fixtures'

const mention = definePlugin({ name: 'mention', node: { kind: 'inline', atom: true } })
const registry = new Registry([...nested, mention])

const p = (...children: (Node | string)[]): ElementNode =>
  el('paragraph', ...children.map((c) => (typeof c === 'string' ? txt(c) : c)))

describe('schema predicates', () => {
  const d = doc(el('quote', el('bulletList', el('listItem', p('a', el('mention'), 'b')))), p('c'))

  it('isBlock: elements that are not inline; unknown element types count as blocks', () => {
    expect(isBlock(p('a'), registry)).toBe(true)
    expect(isBlock(el('quote'), registry)).toBe(true)
    expect(isBlock(el('mystery'), registry)).toBe(true)
    expect(isBlock(el('mention'), registry)).toBe(false)
    expect(isBlock(txt('a'), registry)).toBe(false)
    expect(isBlock(undefined, registry)).toBe(false)
  })

  it('isContainer: registered non-atom blocks that are not textblocks', () => {
    expect(isContainer(el('quote'), registry)).toBe(true)
    expect(isContainer(el('tableRow'), registry)).toBe(true)
    expect(isContainer(p('a'), registry)).toBe(false)
    expect(isContainer(el('code'), registry)).toBe(false)
    expect(isContainer(el('mystery'), registry)).toBe(false)
    expect(isContainer(el('mention'), registry)).toBe(false)
    expect(isContainer(txt('a'), registry)).toBe(false)
  })

  it('childrenAt / typeAt read the doc at the root and an element below it', () => {
    expect(childrenAt(d, [])).toBe(d.children)
    expect(typeAt(d, [])).toBe('doc')
    expect(typeAt(d, [0, 0])).toBe('bulletList')
    expect(childrenAt(d, [0, 0])).toHaveLength(1)
  })

  it('blockAt: the nearest block on a path, the node itself only with `self`', () => {
    expect(blockAt(d, registry, [0, 0, 0, 0, 1], false)).toEqual([0, 0, 0, 0])
    expect(blockAt(d, registry, [0, 0, 0, 0], false)).toEqual([0, 0, 0])
    expect(blockAt(d, registry, [0, 0, 0, 0], true)).toEqual([0, 0, 0, 0])
    expect(blockAt(d, registry, [1], false)).toBeNull()
  })

  it('blockPathOf throws where blockAt has none', () => {
    expect(blockPathOf(d, registry, [0, 0, 0, 0, 0])).toEqual([0, 0, 0, 0])
    expect(() => blockPathOf(d, registry, [1])).toThrow('No block contains [1]')
  })

  it('blockAncestorOfType: the innermost block of a type on a path, past blocks of other types', () => {
    expect(blockAncestorOfType(d, registry, [0, 0, 0, 0, 0], 'quote')).toEqual([0])
    expect(blockAncestorOfType(d, registry, [0, 0, 0, 0, 0], 'paragraph')).toEqual([0, 0, 0, 0])
    expect(blockAncestorOfType(d, registry, [0, 0, 0, 0, 0], 'table')).toBeNull()
  })

  it('stub is an empty element of a type', () => {
    expect(stub('quote')).toEqual({ id: '', type: 'quote', data: {}, children: [] })
  })
})

describe('schema validity', () => {
  it('validContent: the content match, the marks and `\\n` of the direct texts; opaque owners are not checked', () => {
    expect(validContent(registry, 'paragraph', [txt('a', 'bold')])).toBe(true)
    expect(validContent(registry, 'paragraph', [txt('a\nb')])).toBe(false)
    expect(validContent(registry, 'code', [txt('a\nb')])).toBe(true)
    expect(validContent(registry, 'code', [txt('a', 'bold')])).toBe(false)
    expect(validContent(registry, 'code', [el('mention')])).toBe(false)
    expect(validContent(registry, 'bulletList', [p('a')])).toBe(false)
    expect(validContent(registry, 'mystery', [txt('a\nb')])).toBe(true)
    expect(validContent(registry, 'mention', [txt('a')])).toBe(true)
  })

  it('validAt reads the content of the element (or doc) at a path', () => {
    const d = doc(el('quote', p('a')), el('code', txt('x', 'bold')))
    expect(validAt(d, registry, [])).toBe(true)
    expect(validAt(d, registry, [0])).toBe(true)
    expect(validAt(d, registry, [1])).toBe(false)
  })

  it('validNode checks the whole subtree', () => {
    expect(validNode(el('quote', el('bulletList', el('listItem', p('a')))), registry)).toBe(true)
    expect(validNode(el('quote', el('bulletList', el('listItem', p('a\nb')))), registry)).toBe(false)
    expect(validNode(el('mystery', txt('a\nb')), registry)).toBe(true)
    expect(validNode(txt('a\nb'), registry)).toBe(true)
  })

  it('acceptsAppended: the moved children fit after the kept ones, with their marks and `\\n` allowed', () => {
    expect(acceptsAppended(registry, 'paragraph', [txt('a')], [txt('b', 'bold')])).toBe(true)
    expect(acceptsAppended(registry, 'paragraph', [txt('a')], [txt('b\nc')])).toBe(false)
    expect(acceptsAppended(registry, 'code', [txt('a')], [txt('b', 'bold')])).toBe(false)
    expect(acceptsAppended(registry, 'bulletList', [], [p('a')])).toBe(false)
  })

  // Divergence fixed by the consolidation: `isValidDoc` did not check `\n` (rule 11), which every
  // other validity check (`validAt`, `validNode`, `canJoin`) did.
  it('isValidDoc rejects a `\\n` in rich inline content, at any depth, and keeps it in text-only content', () => {
    expect(isValidDoc(doc(p('a\nb')), registry)).toBe(false)
    expect(isValidDoc(doc(el('quote', p('a\nb'))), registry)).toBe(false)
    expect(isValidDoc(doc(el('code', txt('a\nb'))), registry)).toBe(true)
  })
})
