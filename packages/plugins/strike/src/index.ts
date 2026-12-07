/**
 * Strike mark (`@penline/strike`). Renders `<s>`; `options.HTMLAttributes` is merged into it.
 * No React view, so no `data-*` attributes and no parts.
 */
import { definePlugin, markInputRule, mergeAttrs, type Command, type HTMLAttributes } from '@penline/core'

export interface StrikeOptions {
  /** Extra attributes merged into the `<s>`. */
  HTMLAttributes: HTMLAttributes
}

const NAME = 'strike'

export const strike = definePlugin({
  name: NAME,
  options: { HTMLAttributes: {} } as StrikeOptions,
  mark: { render: (_, { options }) => ({ tag: 's', attrs: mergeAttrs(options.HTMLAttributes, {}) }) },
  parseHTML: [
    { tag: 's' },
    { tag: 'del' },
    { tag: 'strike' },
    // `text-decoration` may list several lines (`underline line-through`); `none` is not a strike.
    { style: 'text-decoration', getData: (_, v) => (/\bline-through\b/.test(v ?? '') ? {} : false) },
    { style: 'text-decoration-line', getData: (_, v) => (/\bline-through\b/.test(v ?? '') ? {} : false) },
  ],
  // Without a selection a mark edit has no target: the command reports that it did nothing.
  commands: () => ({
    toggleStrike: (): Command => ({ tr }) => tr.selection !== null && tr.toggleMark(NAME).rejected === null,
    setStrike: (): Command => ({ tr }) => tr.selection !== null && tr.addMark({ type: NAME, data: {} }).rejected === null,
    unsetStrike: (): Command => ({ tr }) => tr.selection !== null && tr.removeMark(NAME).rejected === null,
  }),
  // `Mod-Shift-s` is what most editors use; `Mod-Shift-x` is Google Docs' and avoids a browser's "Save as".
  keymap: (ctx) => ({
    'Mod-Shift-s': () => ctx.commands.toggleStrike(),
    'Mod-Shift-x': () => ctx.commands.toggleStrike(),
  }),
  onBeforeInput: (intent, ctx) => (intent.inputType === 'formatStrikeThrough' ? ctx.commands.toggleStrike() : false),
  // `~~text~~`: the text starts and ends with a non-space and holds no `~`; a third `~` before the
  // opening pair keeps it from opening one. Lookbehind needs Safari 16.4+.
  inputRules: [{ match: /(?<!~)~~([^~\s](?:[^~]*[^~\s])?)~~$/, handler: markInputRule(NAME, 2) }],
})
