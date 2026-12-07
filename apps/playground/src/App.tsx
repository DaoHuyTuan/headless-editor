import { useEffect, useRef, useState } from 'react'
import { DragHandle } from '@penline/dnd/react'
import { BlockMenu } from '@penline/block-menu/react'
import { ButtonView } from '@penline/button/react'
import { CodeBlockView } from '@penline/code-block/react'
import { LinkPopover } from '@penline/link/react'
import { taskItemView } from '@penline/list/react'
import { MentionSuggestion, MentionView, type MentionViewProps } from '@penline/mention/react'
import { EditorContent, useEditor } from '@penline/react'
import { TagSuggestion, TagView, type TagViewProps } from '@penline/tag/react'
import { SlashMenu } from '@penline/slash-menu/react'
import { toggleNodeViews } from '@penline/toggle/react'
import { CodePanel } from './CodePanel'
import { pluginSetOf, pluginSets, type PlaygroundEditor, type PluginSetKey } from './editor'
import { fakeUpload, onUploadError, revokeFakeUploads } from './fake-upload'
import { fetchTags, onCreateTag } from './fake-tags'
import { fetchUsers } from './fake-users'
import { ImageViewKindContext, PlaygroundImageView } from './image-views'
import { Sidebar } from './Sidebar'
import type { Story } from './stories'
import { Toolbar } from './Toolbar'
import { useStory } from './use-story'

// Module-level: the same identities on every render, so `useEditor` never re-applies the options
// (an inline object would re-render every node view of the type).
// `?nativeToggle=1` leaves toggles to their renderHTML (`<details>` / `<summary>`, no React view).
const nativeToggle = new URLSearchParams(window.location.search).get('nativeToggle') === '1'
const nodeViews = {
  image: PlaygroundImageView,
  button: ButtonView,
  mention: PlaygroundMentionView,
  codeBlock: CodeBlockView,
  taskItem: taskItemView,
  tag: PlaygroundTagView,
  ...(nativeToggle ? {} : toggleNodeViews),
}
/** The button's `onAction` (edit mode never navigates): the playground records the clicks for the e2e tests. */
function onButtonAction(data: unknown) {
  ;((window as unknown as { buttonActions?: unknown[] }).buttonActions ??= []).push(data)
}
const pluginOptions = {
  image: { upload: fakeUpload, onUploadError },
  mention: { fetchUsers },
  button: { onAction: onButtonAction },
  tag: { items: fetchTags, onCreate: onCreateTag },
}
const suggestionClassNames = {
  popup: 'z-10 mt-0.5 min-w-35 rounded border border-neutral-300 bg-white shadow-md',
  list: 'm-0 list-none py-1 pl-0',
  item: 'cursor-pointer px-2.5 py-0.5 data-[selected]:bg-blue-600 data-[selected]:text-white',
}
const slashMenuClassNames = {
  popup: 'z-10 mt-0.5 max-h-72 min-w-56 overflow-y-auto rounded border border-neutral-300 bg-white py-1 shadow-md',
  groupLabel: 'px-2.5 pb-0.5 pt-1.5 text-xs font-semibold uppercase text-neutral-500',
  item: 'flex cursor-pointer items-baseline gap-2 px-2.5 py-0.5 data-[selected]:bg-blue-600 data-[selected]:text-white',
  empty: 'px-2.5 py-0.5 text-neutral-500',
}
const dragHandleClassNames = {
  handle:
    'z-10 -ml-1 flex w-5 cursor-grab items-center justify-center rounded text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 data-[dragging]:cursor-grabbing',
  icon: 'text-xs leading-none tracking-[-2px]',
  indicator: 'z-10 -mt-px h-0.5 rounded bg-blue-500',
  ghost: 'z-20 ml-3 mt-3 max-w-60 truncate rounded border border-neutral-300 bg-white px-2 py-0.5 text-sm opacity-80 shadow-md',
}
const blockMenuClassNames = {
  popup: 'z-20 mt-1 max-h-80 min-w-52 overflow-y-auto rounded border border-neutral-300 bg-white py-1 text-sm shadow-md',
  menu: 'outline-none',
  groupLabel: 'px-2.5 pb-0.5 pt-1.5 text-xs font-semibold uppercase text-neutral-500',
  item: 'flex cursor-pointer items-baseline gap-2 px-2.5 py-0.5 data-[selected]:bg-blue-600 data-[selected]:text-white',
  empty: 'px-2.5 py-0.5 text-neutral-500',
}
const mentionClassNames = { root: 'rounded-sm bg-blue-100 px-0.5 text-blue-800' }
const linkPopoverClassNames = {
  popup: 'z-10 mt-1 flex items-center gap-2 rounded border border-neutral-300 bg-white px-2 py-1 text-sm shadow-md data-[invalid]:border-red-500',
  preview: 'max-w-60 truncate text-blue-700 underline',
  editButton: 'cursor-pointer rounded px-1.5 hover:bg-neutral-100',
  removeButton: 'cursor-pointer rounded px-1.5 text-red-700 hover:bg-neutral-100',
  input: 'w-64 rounded border border-neutral-300 px-1.5 py-0.5 outline-none focus:border-blue-500',
}

/** Module-level for a stable identity (see `nodeViews`). */
function PlaygroundMentionView(props: MentionViewProps) {
  return <MentionView {...props} classNames={mentionClassNames} />
}

const tagClassNames = { root: 'tag-chip' }

/** Module-level for a stable identity (see `nodeViews`). Colors come from styles.css (`data-color`). */
function PlaygroundTagView(props: TagViewProps) {
  return <TagView {...props} classNames={tagClassNames} />
}

export function App() {
  const story = useStory()
  // Bumped when the open story is picked again: its content is reset.
  const [reset, setReset] = useState(0)
  const set = pluginSetOf(story.extras)

  // Re-clicking the open story fires no `hashchange`, so the reset happens here.
  const pick = (s: Story) => {
    if (s === story) setReset((n) => n + 1)
  }

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 md:flex">
      <Sidebar current={story} onPick={pick} />
      <main className="min-w-0 max-w-3xl flex-1 p-4">
        <h1 className="mb-1 text-xl font-semibold">{story.title}</h1>
        <p className="mb-3 text-sm text-neutral-600">{story.description}</p>
        {/* Keyed by the plugin set: a story with other plugins gets a fresh editor. */}
        <StoryEditor key={set} set={set} story={story} reset={reset} />
      </main>
    </div>
  )
}

/**
 * The editor of one plugin set, with its toolbar and popups. Stories of the same set share it: a
 * switch only replaces the content.
 */
function StoryEditor({ set, story, reset }: { set: PluginSetKey; story: Story; reset: number }) {
  const [docOpen, setDocOpen] = useState(false)
  // Typed against the base set: the extras add no commands the toolbar and panels call.
  const editor: PlaygroundEditor = useEditor({
    plugins: pluginSets[set],
    content: story.content,
    nodeViews,
    pluginOptions,
  })

  useEffect(() => {
    if (import.meta.env.DEV) window.editor = editor
  }, [editor])

  // The fake uploads' URLs stay valid while this editor (its doc and history) may show them.
  useEffect(() => () => revokeFakeUploads(), [editor])

  // `useEditor` already got the first story's content; later switches and resets replace it.
  const applied = useRef({ story, reset })
  useEffect(() => {
    if (story === applied.current.story && reset === applied.current.reset) return
    applied.current = { story, reset }
    editor.setContent(story.content)
  }, [editor, story, reset]) // a story is a module-level constant, so this runs once per switch

  return (
    <>
      <Toolbar editor={editor} />
      {/* Node views render through portals inside EditorContent, so they see this context. */}
      <ImageViewKindContext.Provider value={story.imageView ?? 'default'}>
        <EditorContent editor={editor} className="editor min-h-50 whitespace-pre-wrap rounded border border-neutral-300 bg-white p-3 outline-none focus:border-blue-500" data-testid="editor" spellCheck={false} />
      </ImageViewKindContext.Provider>
      <MentionSuggestion editor={editor} classNames={suggestionClassNames} />
      <TagSuggestion editor={editor} classNames={suggestionClassNames} />
      <LinkPopover editor={editor} classNames={linkPopoverClassNames} />
      <SlashMenu editor={editor} classNames={slashMenuClassNames} />
      {set !== 'base' && <DragHandle editor={editor} classNames={dragHandleClassNames} />}
      {set === 'dnd+menu' && <BlockMenu editor={editor} classNames={blockMenuClassNames} />}
      <details data-testid="doc-panel" className="mt-4" onToggle={(e) => setDocOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">Document</summary>
        {/* Serializes on every transaction, so it only renders while open. */}
        {docOpen && <CodePanel editor={editor} />}
      </details>
    </>
  )
}
