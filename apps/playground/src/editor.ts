import type { Editor } from '@penline/core'
import { blockquote } from '@penline/blockquote'
import { bold } from '@penline/bold'
import { codeBlock } from '@penline/code-block'
import { lists } from '@penline/list'
import { fontSize } from '@penline/font-size'
import { image } from '@penline/image'
import { mention } from '@penline/mention'
import { paragraph } from '@penline/paragraph'
import { tablePlugins } from '@penline/table'
import { tag } from '@penline/tag'
import { togglePlugins } from '@penline/toggle'

export const plugins = [paragraph, bold, fontSize, image, mention, codeBlock, blockquote, ...tablePlugins, ...togglePlugins, ...lists, tag] as const

export type PlaygroundEditor = Editor<typeof plugins>
