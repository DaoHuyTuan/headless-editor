import { describe, expectTypeOf, it } from 'vitest'
import { Editor } from '@penline/core'
import { paragraph } from '@penline/paragraph'
import { link, type LinkData, type LinkStorage } from '../src/index'

describe('link types', () => {
  it('types the link commands and storage', () => {
    const ed = new Editor({ plugins: [paragraph, link] })
    expectTypeOf(ed.commands.setLink).parameter(0).toEqualTypeOf<LinkData>()
    expectTypeOf(ed.commands.setLink).returns.toBeBoolean()
    expectTypeOf(ed.commands.unsetLink).toEqualTypeOf<() => boolean>()
    expectTypeOf(ed.commands.toggleLink).parameter(0).toEqualTypeOf<LinkData>()
    expectTypeOf(ed.commands.insertLink).toBeFunction()
    expectTypeOf(ed.storage.link).toEqualTypeOf<LinkStorage>()
  })

  it("gives link's own hooks its typed storage on ctx", () => {
    type Ctx = Parameters<NonNullable<(typeof link)['spec']['keymap']>>[0]
    expectTypeOf<Ctx['storage']>().toEqualTypeOf<LinkStorage>()
    expectTypeOf<Ctx['commands']['setLink']>().toEqualTypeOf<(attrs: LinkData) => boolean>()
  })
})
