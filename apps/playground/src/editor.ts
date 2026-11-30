import type { Editor } from '@penline/core'
import { blockHandle } from '@penline/block-handle'
import { blockMenu } from '@penline/block-menu'
import { blockquote } from '@penline/blockquote'
import { bold } from '@penline/bold'
import { button } from '@penline/button'
import { codeBlock } from '@penline/code-block'
import { divider } from '@penline/divider'
import { link } from '@penline/link'
import { lists } from '@penline/list'
import { fontSize } from '@penline/font-size'
import { image } from '@penline/image'
import { italic } from '@penline/italic'
import { strike } from '@penline/strike'
import { mention } from '@penline/mention'
import { paragraph } from '@penline/paragraph'
// Its default `items` are `defaultSlashItems(editor)`: the built-in commands of this plugin list.
import { slashMenu } from '@penline/slash-menu'
import { tablePlugins } from '@penline/table'
import { tag } from '@penline/tag'
import { togglePlugins } from '@penline/toggle'

export const plugins = [paragraph, bold, italic, strike, link, fontSize, image, mention, codeBlock, blockquote, ...tablePlugins, ...togglePlugins, ...lists, divider, button, tag, slashMenu, blockHandle, blockMenu] as const

export type PlaygroundEditor = Editor<typeof plugins>
