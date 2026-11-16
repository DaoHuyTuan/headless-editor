/**
 * Italic mark (`@penline/italic`). Renders `<em>`; `options.HTMLAttributes` is merged into it.
 * No React view, so no `data-*` attributes and no parts.
 */
import { definePlugin, markInputRule, mergeAttrs, type Command, type HTMLAttributes } from '@penline/core'

export interface ItalicOptions {
  /** Extra attributes merged into the `<em>`. */
  HTMLAttributes: HTMLAttributes
}

const NAME = 'italic'

export const italic = definePlugin({
  name: NAME,
  options: { HTMLAttributes: {} } as ItalicOptions,
  mark: { render: (_, { options }) => ({ tag: 'em', attrs: mergeAttrs(options.HTMLAttributes, {}) }) },
  parseHTML: [
    { tag: 'em', getData: (el) => (el.style.fontStyle === 'normal' ? false : {}) },
    { tag: 'i', getData: (el) => (el.style.fontStyle === 'normal' ? false : {}) },
    { style: 'font-style', getData: (_, v) => (/^(italic|oblique)\b/.test(v ?? '') ? {} : false) },
  ],
  // Without a selection a mark edit has no target: the command reports that it did nothing.
  commands: () => ({
    toggleItalic: (): Command => ({ tr }) => tr.selection !== null && tr.toggleMark(NAME).rejected === null,
    setItalic: (): Command => ({ tr }) => tr.selection !== null && tr.addMark({ type: NAME, data: {} }).rejected === null,
    unsetItalic: (): Command => ({ tr }) => tr.selection !== null && tr.removeMark(NAME).rejected === null,
  }),
  keymap: (ctx) => ({ 'Mod-i': () => ctx.commands.toggleItalic() }),
  onBeforeInput: (intent, ctx) => (intent.inputType === 'formatItalic' ? ctx.commands.toggleItalic() : false),
  // The opening marker follows neither the marker nor a letter or digit (`2*3*`, `café*x*` and
  // `snake_case_` stay as typed); the text starts and ends with a non-space. A `*` after a `*` never
  // opens one, so `**bold**` is left alone, and `* ` (the list rule) cannot match: the text cannot
  // start with a space. The `u` flag makes `\p{L}` cover every script; lookbehind needs Safari 16.4+.
  inputRules: [
    { match: /(?<![*\p{L}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u, handler: markInputRule(NAME, 1) },
    { match: /(?<![_\p{L}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_$/u, handler: markInputRule(NAME, 1) },
  ],
})
