import { createContext, useCallback, useContext, useMemo, type ComponentType, type ReactNode } from 'react'
import type { DataOf, NodeViewPropsOf, OptionsOf, Path, StateOf, StorageOfPlugin } from '@penline/core'
import { NodeContent, dataAttrs, resolveParts, type ReactNodeViewSpec, type ViewCustomization } from '@penline/react'
import { toggleTaskChecked, type taskItem } from './index'

type TaskItemProps = NodeViewPropsOf<typeof taskItem>

/** @experimental Level 4 customization API; may change without a deprecation cycle. */
export interface TaskItemCheckboxProps {
  'data-editor-ignore': ''
  type: 'checkbox'
  checked: boolean
  'aria-label': string
  onChange(): void
}

/** @experimental Level 4 customization API; may change without a deprecation cycle. */
export interface TaskItemApi {
  /** The item's `data.checked`. */
  checked: boolean
  /** Toggles `checked` through the `toggleTaskChecked` command (one undo step; the selection is kept). False when it did not apply. */
  toggle(): boolean
  /** Props for the `<input type="checkbox">` (`data-editor-ignore` included: the editor leaves it alone). */
  checkboxProps: TaskItemCheckboxProps
}

/**
 * The `checked` state of a task item node view and a way to toggle it. `toggle` runs the editor's
 * `toggleTaskChecked` command at the node's current path (`getPos()`), so an `extend`ed command is
 * respected. Memoized while `checked` and the node's identity stay the same.
 * @experimental Level 4 customization API; may change without a deprecation cycle.
 */
export function useTaskItem(props: TaskItemProps): TaskItemApi {
  const checked = props.node.data.checked === true
  const { editor, getPos } = props
  const toggle = useCallback((): boolean => {
    const path = getPos()
    if (!path) return false
    const command = (editor.commands as unknown as { toggleTaskChecked?: (path?: Path) => boolean }).toggleTaskChecked
    if (command) return command(path)
    // Without the command bound (a custom editor setup): the same edit on a tr of its own.
    const tr = editor.createTransaction()
    tr.meta.origin = 'command'
    if (!toggleTaskChecked(tr, path)) return false
    editor.dispatch(tr)
    return true
  }, [editor, getPos])
  return useMemo(
    () => ({
      checked,
      toggle,
      checkboxProps: {
        'data-editor-ignore': '',
        type: 'checkbox',
        checked,
        'aria-label': checked ? 'Mark as not done' : 'Mark as done',
        onChange: () => {
          toggle()
        },
      },
    }),
    [checked, toggle],
  )
}

const TaskItemContext = createContext<TaskItemApi | null>(null)

/**
 * The `TaskItemApi` provided by `TaskItem.Root`, for replacement parts.
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export function useTaskItemContext(): TaskItemApi {
  const value = useContext(TaskItemContext)
  if (!value) throw new Error('@penline/list: TaskItem parts must be rendered inside <TaskItem.Root>')
  return value
}

/** @experimental */
export interface TaskItemPartProps {
  className?: string
  children?: ReactNode
}

/**
 * The parts of the task item view. `Root` is `<div data-penline-task-item data-checked?>` and
 * provides the `TaskItemApi`; `Checkbox` is a `contenteditable="false"` `<label>` holding the
 * checkbox, beside the content; `Content` holds the item's editable blocks. Never render `Content`
 * inside `Checkbox` or any other `contentEditable={false}` element.
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export const TaskItem = {
  Root({ value, className, children }: TaskItemPartProps & { value: TaskItemApi }) {
    return (
      <TaskItemContext.Provider value={value}>
        <div data-penline-task-item="" {...dataAttrs({ checked: value.checked })} className={className}>
          {children}
        </div>
      </TaskItemContext.Provider>
    )
  },
  Checkbox({ className }: TaskItemPartProps) {
    const { checkboxProps } = useTaskItemContext()
    return (
      <label contentEditable={false} suppressContentEditableWarning>
        <input {...checkboxProps} className={className} />
      </label>
    )
  },
  Content({ className }: TaskItemPartProps) {
    return <NodeContent className={className} />
  },
}

type TaskItemParts = {
  checkbox: ComponentType<TaskItemPartProps>
  content: ComponentType<TaskItemPartProps>
}

export type TaskItemViewProps = TaskItemProps & ViewCustomization<TaskItemParts>

/**
 * Default React node view of a task item: a clickable checkbox beside the item's content. Register
 * it with its container tag, `taskItemView` (`{ component: TaskItemView, as: 'li' }`), so the list
 * stays `ul > li`. Stable attributes: `data-penline-task-item` on the root (inside the `li`),
 * `data-checked` when checked. `parts` / `classNames` keys: `root`, `checkbox` (`classNames.checkbox`
 * goes on the `<input>`), `content`.
 */
export function TaskItemView({ parts, classNames, ...props }: TaskItemViewProps) {
  const api = useTaskItem(props)
  const P = resolveParts<TaskItemParts>({ checkbox: TaskItem.Checkbox, content: TaskItem.Content }, parts)
  return (
    <TaskItem.Root value={api} className={classNames?.root}>
      {P.checkbox && <P.checkbox className={classNames?.checkbox} />}
      {P.content && <P.content className={classNames?.content} />}
    </TaskItem.Root>
  )
}

/** A task item node view with its container tag (see `taskItemView`). */
export type TaskItemNodeViewSpec = ReactNodeViewSpec<
  DataOf<typeof taskItem>,
  OptionsOf<typeof taskItem>,
  StorageOfPlugin<typeof taskItem>,
  StateOf<typeof taskItem>
>

/**
 * The task item view with its `li` container, for `useEditor({ nodeViews: { taskItem: taskItemView } })`.
 * A customized view keeps the tag: `{ component: MyTaskItemView, as: 'li' }`.
 */
export const taskItemView: TaskItemNodeViewSpec = { component: TaskItemView, as: 'li' }
