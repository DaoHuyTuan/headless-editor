import type { Editor } from '@penline/core'
import { dnd } from '@penline/dnd'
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

/** The plugins of every story. @penline/dnd and @penline/block-menu join only the stories that show them. */
export const plugins = [paragraph, bold, italic, strike, link, fontSize, image, mention, codeBlock, blockquote, ...tablePlugins, ...togglePlugins, ...lists, divider, button, tag, slashMenu] as const

/** A plugin a story adds to the base list (`Story.extras`). */
export type Extra = 'dnd' | 'blockMenu'
/** The plugin lists the stories use; switching between them recreates the editor. */
export type PluginSetKey = 'base' | 'dnd' | 'dnd+menu'

// Module-level: one identity per set, so `useEditor` never sees a new list on a re-render.
export const pluginSets = {
  base: plugins,
  dnd: [...plugins, dnd] as const,
  'dnd+menu': [...plugins, dnd, blockMenu] as const,
}

/** The plugin set for a story's extras (the block menu needs dnd's handle). */
export function pluginSetOf(extras: readonly Extra[] = []): PluginSetKey {
  if (extras.includes('blockMenu')) return 'dnd+menu'
  return extras.includes('dnd') ? 'dnd' : 'base'
}

/** Typed against the base set: the extras add no commands the playground calls. */
export type PlaygroundEditor = Editor<typeof plugins>
