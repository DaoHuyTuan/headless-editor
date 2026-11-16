import { describe, expectTypeOf, it } from 'vitest'
import { Editor } from '@penline/core'
import { paragraph } from '@penline/paragraph'
import { strike } from '../src/index'

describe('strike types', () => {
  it('types toggleStrike when strike is in the plugin list', () => {
    const ed = new Editor({ plugins: [paragraph, strike] })
    expectTypeOf(ed.commands.toggleStrike).returns.toBeBoolean()
    expectTypeOf(ed.commands.setStrike).toBeFunction()
    expectTypeOf(ed.commands.unsetStrike).toBeFunction()
  })

  it("gives strike's own hooks its typed commands on ctx", () => {
    type Ctx = Parameters<NonNullable<(typeof strike)['spec']['keymap']>>[0]
    expectTypeOf<Ctx['commands']['toggleStrike']>().toEqualTypeOf<() => boolean>()
  })
})
