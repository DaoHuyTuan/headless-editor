import { describe, expectTypeOf, it } from 'vitest'
import { Editor } from '@penline/core'
import { paragraph } from '@penline/paragraph'
import { italic } from '../src/index'

describe('italic types', () => {
  it('types toggleItalic when italic is in the plugin list', () => {
    const ed = new Editor({ plugins: [paragraph, italic] })
    expectTypeOf(ed.commands.toggleItalic).returns.toBeBoolean()
    expectTypeOf(ed.commands.setItalic).toBeFunction()
    expectTypeOf(ed.commands.unsetItalic).toBeFunction()
  })

  it("gives italic's own hooks its typed commands on ctx", () => {
    type Ctx = Parameters<NonNullable<(typeof italic)['spec']['keymap']>>[0]
    expectTypeOf<Ctx['commands']['toggleItalic']>().toEqualTypeOf<() => boolean>()
  })
})
