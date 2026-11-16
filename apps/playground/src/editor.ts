import type { Editor } from '@penline/core'
import { blockquote } from '@penline/blockquote'
import { bold } from '@penline/bold'
import { codeBlock } from '@penline/code-block'
import { lists } from '@penline/list'
import { fontSize } from '@penline/font-size'
import { image } from '@penline/image'
import { mention } from '@penline/mention'
import { paragraph } from '@penline/paragraph'
import { defaultSlashItems, slashMenu } from '@penline/slash-menu'
import { tablePlugins } from '@penline/table'
import { togglePlugins } from '@penline/toggle'

const slash = slashMenu.configure({ items: ({ editor }) => defaultSlashItems(editor) })

export const plugins = [paragraph, bold, fontSize, image, mention, codeBlock, blockquote, ...tablePlugins, ...togglePlugins, ...lists, slash] as const

export type PlaygroundEditor = Editor<typeof plugins>
