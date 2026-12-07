import type { Doc } from '@penline/core'
import type { Extra } from './editor'

export type StoryId =
  | 'empty'
  | 'paragraphs'
  | 'pastedHtml'
  | 'unknownBlock'
  | 'bold'
  | 'marks'
  | 'fontSizes'
  | 'image'
  | 'customImage'
  | 'mention'
  | 'tags'
  | 'codeBlock'
  | 'blockquote'
  | 'table'
  | 'toggle'
  | 'lists'
  | 'dividerButton'
  | 'link'
  | 'slashMenu'
  | 'dnd'
  | 'blockMenu'

export interface Story {
  id: StoryId
  group: string
  slug: string
  title: string
  /** One sentence saying what to try. */
  description: string
  content: Doc | string
  /** Which React view renders images: the default `ImageView`, or a custom view built from the image hooks only. */
  imageView?: 'default' | 'custom'
  /**
   * Plugins added to the base list for this story only (default none). Every other story runs without
   * them: no drag handle, no block menu, no block-move keys.
   */
  extras?: readonly Extra[]
}

const unknownBlockDoc: Doc = {
  type: 'doc',
  children: [
    { id: 'unknown-heading', type: 'heading', data: { level: 1 }, children: [{ text: 'Title', marks: [] }] },
    { id: 'body', type: 'paragraph', data: {}, children: [{ text: 'Body text', marks: [] }] },
  ],
}

/** A 1×1 png (one blue pixel). */
const PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPwqv3/HwAFoQLGyKhj2wAAAABJRU5ErkJggg=='

const imageDoc: Doc = {
  type: 'doc',
  children: [
    { id: 'before', type: 'paragraph', data: {}, children: [{ text: 'before', marks: [] }] },
    { id: 'img', type: 'image', data: { src: PIXEL_PNG, alt: '', width: 120 }, children: [] },
    { id: 'after', type: 'paragraph', data: {}, children: [{ text: 'after', marks: [] }] },
  ],
}

const mentionDoc: Doc = {
  type: 'doc',
  children: [
    {
      id: 'greeting',
      type: 'paragraph',
      data: {},
      children: [
        { text: 'Hi ', marks: [] },
        { id: 'm-anna', type: 'mention', data: { userId: 'u-anna', label: 'Anna' }, children: [] },
        { text: ' and ', marks: [] },
        { id: 'm-bob', type: 'mention', data: { userId: 'u-bob', label: 'Bob' }, children: [] },
        { text: ', welcome!', marks: [] },
      ],
    },
  ],
}

const tagsDoc: Doc = {
  type: 'doc',
  children: [
    {
      id: 'tagged',
      type: 'paragraph',
      data: {},
      children: [
        { text: 'Filed as ', marks: [] },
        { id: 'tag-bug', type: 'tag', data: { id: 't-bug', label: 'bug', color: 'red' }, children: [] },
        { text: ' and ', marks: [] },
        { id: 'tag-docs', type: 'tag', data: { id: 't-docs', label: 'docs', color: 'blue' }, children: [] },
        { text: ' today', marks: [] },
      ],
    },
  ],
}

const codeBlockDoc: Doc = {
  type: 'doc',
  children: [
    { id: 'intro', type: 'paragraph', data: {}, children: [{ text: 'A JS snippet:', marks: [] }] },
    {
      id: 'code',
      type: 'codeBlock',
      data: { language: 'javascript' },
      children: [{ text: 'function greet(name) {\n  return `Hello, ${name}!`\n}', marks: [] }],
    },
    { id: 'outro', type: 'paragraph', data: {}, children: [{ text: 'after', marks: [] }] },
  ],
}

const blockquoteDoc: Doc = {
  type: 'doc',
  children: [
    { id: 'bq-intro', type: 'paragraph', data: {}, children: [{ text: 'Type "> " at the start of a paragraph, or press Mod-Shift-B.', marks: [] }] },
    {
      id: 'bq',
      type: 'blockquote',
      data: {},
      children: [
        { id: 'bq-1', type: 'paragraph', data: {}, children: [{ text: 'A quote with', marks: [] }] },
        { id: 'bq-2', type: 'paragraph', data: {}, children: [{ text: 'two paragraphs.', marks: [] }] },
      ],
    },
    { id: 'bq-outro', type: 'paragraph', data: {}, children: [{ text: 'after', marks: [] }] },
  ],
}

const toggleDoc: Doc = {
  type: 'doc',
  children: [
    {
      id: 'faq',
      type: 'toggle',
      data: { open: true },
      children: [
        { id: 'faq-summary', type: 'toggleSummary', data: {}, children: [{ text: 'What is a toggle?', marks: [] }] },
        {
          id: 'faq-body',
          type: 'toggleBody',
          data: {},
          children: [{ id: 'faq-answer', type: 'paragraph', data: {}, children: [{ text: 'A block whose body can be collapsed.', marks: [] }] }],
        },
      ],
    },
    {
      id: 'closed',
      type: 'toggle',
      data: { open: false },
      children: [
        { id: 'closed-summary', type: 'toggleSummary', data: {}, children: [{ text: 'Collapsed', marks: [] }] },
        {
          id: 'closed-body',
          type: 'toggleBody',
          data: {},
          children: [{ id: 'closed-text', type: 'paragraph', data: {}, children: [{ text: 'Hidden until opened.', marks: [] }] }],
        },
      ],
    },
    { id: 'toggle-after', type: 'paragraph', data: {}, children: [{ text: 'after', marks: [] }] },
  ],
}

const bhPara = (id: string, text: string) => ({ id, type: 'paragraph', data: {}, children: [{ text, marks: [] }] })
const bhItem = (id: string, text: string, ...rest: Doc['children']) => ({ id, type: 'listItem', data: {}, children: [bhPara(`${id}-p`, text), ...rest] })
const bhCell = (id: string, ...children: Doc['children']) => ({ id, type: 'tableCell', data: {}, children })

/** Nested content to drag around: paragraphs, a nested list, a quote, a toggle and a table. */
const dndDoc: Doc = {
  type: 'doc',
  children: [
    bhPara('bh-first', 'First paragraph'),
    bhPara('bh-second', 'Second paragraph'),
    {
      id: 'bh-list',
      type: 'bulletList',
      data: {},
      children: [
        bhItem('bh-one', 'Item one', { id: 'bh-nested', type: 'bulletList', data: {}, children: [bhItem('bh-inner', 'Nested item')] }),
        bhItem('bh-two', 'Item two'),
      ],
    },
    { id: 'bh-quote', type: 'blockquote', data: {}, children: [bhPara('bh-quoted', 'Quoted paragraph')] },
    {
      id: 'bh-toggle',
      type: 'toggle',
      data: { open: true },
      children: [
        { id: 'bh-summary', type: 'toggleSummary', data: {}, children: [{ text: 'Toggle summary', marks: [] }] },
        { id: 'bh-body', type: 'toggleBody', data: {}, children: [bhPara('bh-inside', 'Inside the toggle')] },
      ],
    },
    {
      id: 'bh-table',
      type: 'table',
      data: {},
      children: [
        {
          id: 'bh-row',
          type: 'tableRow',
          data: {},
          children: [bhCell('bh-cell-a', bhPara('bh-a1', 'Cell A1'), bhPara('bh-a2', 'Cell A2')), bhCell('bh-cell-b', bhPara('bh-b1', 'Cell B1'), bhPara('bh-b2', 'Cell B2'))],
        },
      ],
    },
    bhPara('bh-last', 'Last paragraph'),
  ],
}

/** The stories in sidebar order. */
export const stories: readonly Story[] = [
  {
    id: 'empty',
    group: 'Basics',
    slug: 'empty',
    title: 'Empty',
    description: 'Start from an empty document and type.',
    content: { type: 'doc', children: [] },
  },
  {
    id: 'paragraphs',
    group: 'Basics',
    slug: 'paragraphs',
    title: 'Paragraphs',
    description: 'Edit, split and merge paragraphs with Enter and Backspace.',
    content: '<p>The first paragraph.</p><p>The second paragraph.</p><p>The third paragraph.</p>',
  },
  {
    id: 'pastedHtml',
    group: 'Basics',
    slug: 'pasted-html',
    title: 'Pasted HTML',
    description: 'Messy HTML as pasted from other apps: styled bold, fake-normal bold, unknown tags and loose text.',
    content:
      '<meta charset="utf-8"><div><span style="font-weight:700">Bold via style</span> then plain</div>' +
      '<p>Para with <b style="font-weight:normal">not bold</b> and <em>unknown em</em></p>loose text',
  },
  {
    id: 'unknownBlock',
    group: 'Basics',
    slug: 'unknown-block',
    title: 'Unknown block',
    description: 'A block type no plugin registers is kept losslessly and rendered as a non-editable placeholder.',
    content: unknownBlockDoc,
  },
  {
    id: 'bold',
    group: 'Bold',
    slug: 'basic',
    title: 'Bold',
    description: 'Select text and press Ctrl/Cmd+B to toggle bold.',
    content: '<p>Some <strong>bold</strong> text and some <b>more bold</b>.</p>',
  },
  {
    id: 'marks',
    group: 'Marks',
    slug: 'bold-italic-strike',
    title: 'Marks',
    description:
      'Bold (Ctrl/Cmd+B), italic (Ctrl/Cmd+I, *text*, _text_) and strikethrough (Ctrl/Cmd+Shift+S, ~~text~~) combine.',
    content:
      '<p>Plain, <strong>bold</strong>, <em>italic</em>, <s>struck</s> and <strong><em><s>all three</s></em></strong>.</p>' +
      '<p>Pasted markup: <i>i</i>, <del>del</del> and <span style="text-decoration:line-through">line-through</span>.</p>',
  },
  {
    id: 'fontSizes',
    group: 'Font size',
    slug: 'sizes',
    title: 'Font sizes',
    description: 'Select text and change its font size; sizes combine with bold.',
    content:
      '<p>Default, <span style="font-size:12px">small 12px</span>, <span style="font-size:16px">16px</span>, ' +
      '<span style="font-size:24px">large 24px</span> and <span style="font-size:32px">huge 32px</span>.</p>' +
      '<p><span style="font-size:24px">A 24px line with <strong>bold</strong> inside.</span></p>',
  },
  {
    id: 'image',
    group: 'Image',
    slug: 'default',
    title: 'Image',
    description: 'Click the image to select it, then resize it or press Backspace to remove it.',
    content: imageDoc,
  },
  {
    id: 'customImage',
    group: 'Image',
    slug: 'custom-view',
    title: 'Custom image view',
    description: 'The same image, rendered by a custom view built from the image hooks only.',
    content: imageDoc,
    imageView: 'custom',
  },
  {
    id: 'mention',
    group: 'Mention',
    slug: 'basic',
    title: 'Mention',
    description: 'Type @ to search users; Backspace after a mention removes it whole.',
    content: mentionDoc,
  },
  {
    id: 'tags',
    group: 'Tag',
    slug: 'basic',
    title: 'Tags',
    description: 'Type # to pick a tag (Enter, Tab or click) or create a new one; Backspace after a tag removes it whole.',
    content: tagsDoc,
  },
  {
    id: 'codeBlock',
    group: 'Code block',
    slug: 'javascript',
    title: 'Code block',
    description: 'Type inside the snippet; Enter inserts a newline within the block.',
    content: codeBlockDoc,
  },
  {
    id: 'blockquote',
    group: 'Blockquote',
    slug: 'quote',
    title: 'Blockquote',
    description: "Type '> ' to quote a paragraph; Enter in an empty quote paragraph and Backspace at its start leave the quote.",
    content: blockquoteDoc,
  },
  {
    id: 'table',
    group: 'Table',
    slug: 'basic',
    title: 'Table',
    description: 'Type in cells; Tab and Shift+Tab move between them, Tab in the last cell adds a row.',
    content:
      '<p>Before the table.</p>' +
      '<table><thead><tr><th>Name</th><th>Role</th></tr></thead>' +
      '<tbody><tr><td>Ada</td><td>Engineer</td></tr><tr><td>Linus</td><td>Maintainer</td></tr></tbody></table>' +
      '<p>After the table.</p>',
  },
  {
    id: 'toggle',
    group: 'Toggle',
    slug: 'basic',
    title: 'Toggle',
    description: 'Click the arrow to collapse or expand; type ">> " at the start of a paragraph for a new toggle.',
    content: toggleDoc,
  },
  {
    id: 'lists',
    group: 'List',
    slug: 'nested',
    title: 'Lists',
    description:
      'Type "- ", "1. " or "[ ] " to start a list; Enter, Tab / Shift-Tab and Backspace at an item start nest and lift items.',
    content:
      '<p>Shopping:</p><ul><li><p>Fruit</p><ul><li><p>Apples</p></li><li><p>Pears</p></li></ul></li><li><p>Bread</p></li></ul>' +
      '<ol><li><p>First</p></li><li><p>Second</p></li></ol>' +
      '<ul data-type="taskList"><li data-type="taskItem" data-checked><p>Done</p></li><li data-type="taskItem"><p>To do</p></li></ul>' +
      '<p>After the lists.</p>',
  },
  {
    id: 'dividerButton',
    group: 'Divider and button',
    slug: 'basic',
    title: 'Divider and button',
    description:
      'Type "---" in an empty paragraph for a divider; click a button to select it and edit its label, link and style.',
    content:
      '<p>Above the rule.</p><hr><p>Below the rule.</p>' +
      '<a role="button" href="https://example.com" data-variant="primary">Sign up</a>' +
      '<a role="button" data-variant="secondary">Learn more</a>' +
      '<p>After the buttons.</p>',
  },
  {
    id: 'link',
    group: 'Link',
    slug: 'basic',
    title: 'Link',
    description:
      'Put the caret in a link to open, edit or remove it; select text and press Ctrl/Cmd+K to link it. A URL typed before a space becomes a link.',
    content:
      '<p>Read the <a href="https://example.com/docs" title="Docs">documentation</a> or write to <a href="mailto:team@example.com">the team</a>.</p>' +
      '<p>Select some words here and press Ctrl/Cmd+K.</p>' +
      '<p><a href="https://example.com/start">Start</a> of a block.</p>',
  },
  {
    id: 'slashMenu',
    group: 'Slash menu',
    slug: 'basic',
    title: 'Slash menu',
    description: 'Type / at the start of a line or after a space; filter, then Enter or Tab to run a command, Escape to close.',
    content: '<p>Type / below to insert a block.</p><p></p>',
  },
  {
    id: 'dnd',
    group: 'Drag and drop',
    slug: 'nested',
    title: 'Drag and drop',
    description:
      'Hover a block and drag its handle to move it, into or out of lists, quotes, toggles and cells (Escape cancels); Ctrl/Cmd+Shift+ArrowUp / ArrowDown moves the caret block.',
    content: dndDoc,
    extras: ['dnd'],
  },
  {
    id: 'blockMenu',
    group: 'Drag and drop',
    slug: 'menu',
    title: 'Block menu',
    description:
      'Click a block’s handle (or press Alt-F10, then Enter) to open its menu: turn it into another type, duplicate or delete it; Escape closes the menu.',
    content: dndDoc,
    extras: ['dnd', 'blockMenu'],
  },
]

/** The stories grouped for the sidebar, in first-appearance order. */
export const storyGroups: readonly { name: string; stories: readonly Story[] }[] = stories.reduce<
  { name: string; stories: Story[] }[]
>((groups, story) => {
  const group = groups.find((g) => g.name === story.group)
  if (group) group.stories.push(story)
  else groups.push({ name: story.group, stories: [story] })
  return groups
}, [])
