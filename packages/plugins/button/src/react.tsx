/**
 * React node view of the button plugin (`@penline/button/react`).
 *
 * `ButtonView` renders the button and, while the node is node-selected, a small inline editor (label,
 * href, variant). Stable attributes: `data-penline-button-view` on the root, `data-selected` when
 * node-selected; the rendered control carries `data-penline-button` and `data-variant`, the editor
 * `data-penline-button-editor`. Parts (`parts` / `classNames` keys, `classNames.root` too): `button`,
 * `editor`, `labelInput`, `hrefInput`, `variantSelect`. Parts are @experimental. See
 * docs/plugin-authoring.md.
 *
 * Edit mode never navigates: a click on the rendered button only selects the node (the core) and calls
 * `options.onAction(data)` when the app set one.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentType,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import type { NodeViewPropsOf } from '@penline/core'
import { dataAttrs, resolveParts, type ViewCustomization } from '@penline/react'
import { safeHref } from './href-policy'
import type { button, ButtonData, ButtonVariant } from './index'

/** The props of a button node view. */
export type ButtonProps = NodeViewPropsOf<typeof button>

/** @experimental */
export interface ButtonInputProps {
  'data-editor-ignore': ''
  'aria-label': string
  value: string
  onFocus(e: FocusEvent<HTMLInputElement>): void
  onChange(e: ChangeEvent<HTMLInputElement>): void
  onBlur(e: FocusEvent<HTMLInputElement>): void
  onKeyDown(e: KeyboardEvent<HTMLInputElement>): void
}

/** @experimental */
export interface ButtonSelectProps {
  'data-editor-ignore': ''
  'aria-label': string
  value: ButtonVariant
  onChange(e: ChangeEvent<HTMLSelectElement>): void
}

/**
 * A text field of the node's data as a local draft: committed (one undo step) on blur or Enter,
 * reverted on Escape. Outside changes (undo, redo, another view) replace the draft unless the input
 * is focused. `commit` returns false when the change was refused (the draft is then reverted).
 */
function useDraft(value: string, label: string, commit: (next: string) => boolean): ButtonInputProps {
  const [draft, setDraft] = useState(value)
  const draftRef = useRef(value)
  const committedRef = useRef(value)
  const focusedRef = useRef(false)
  const dirtyRef = useRef(false)

  useEffect(() => {
    committedRef.current = value
    if (!focusedRef.current) {
      draftRef.current = value
      setDraft(value)
    }
  }, [value])

  const change = (next: string, dirty = false) => {
    dirtyRef.current = dirty
    draftRef.current = next
    setDraft(next)
  }

  const save = () => {
    if (!dirtyRef.current) return
    dirtyRef.current = false
    const next = draftRef.current
    if (next === committedRef.current) return
    const previous = committedRef.current
    committedRef.current = next
    if (!commit(next)) {
      committedRef.current = previous
      change(previous)
    }
  }

  return {
    'data-editor-ignore': '',
    'aria-label': label,
    value: draft,
    onFocus: () => {
      focusedRef.current = true
    },
    onChange: (e) => change(e.target.value, true),
    onBlur: () => {
      focusedRef.current = false
      save()
      if (draftRef.current !== committedRef.current) change(committedRef.current)
    },
    onKeyDown: (e) => {
      if (e.key === 'Enter') save()
      else if (e.key === 'Escape') {
        change(committedRef.current)
        e.currentTarget.blur()
      }
    },
  }
}

/** @experimental */
export interface ButtonApi {
  label: string
  /** `data.href` when it passes `safeHref`, else undefined. */
  href: string | undefined
  variant: ButtonVariant
  selected: boolean
  /** Click handler of the rendered control: never navigates; calls `options.onAction`. */
  onClick(e: MouseEvent<HTMLElement>): void
  labelProps: ButtonInputProps
  hrefProps: ButtonInputProps
  variantProps: ButtonSelectProps
}

/**
 * The state and handlers of a button node view, the value `Button.Root` provides to its parts.
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export function useButton(props: ButtonProps): ButtonApi {
  const { label, href, variant } = props.node.data
  const { updateData, options } = props
  const data = props.node.data as ButtonData
  const labelProps = useDraft(label, 'Button label', (next) => updateData({ label: next }))
  // An empty href clears it (the schema drops it); an unsafe one is refused and reverted.
  const hrefProps = useDraft(href ?? '', 'Button link', (next) => updateData({ href: next.trim() }))
  return {
    label,
    href: href !== undefined ? (safeHref(href) ?? undefined) : undefined,
    variant: variant ?? 'primary',
    selected: props.selected,
    onClick: (e) => {
      e.preventDefault()
      options.onAction?.(data)
    },
    labelProps,
    hrefProps,
    variantProps: {
      'data-editor-ignore': '',
      'aria-label': 'Button style',
      value: variant ?? 'primary',
      onChange: (e) => {
        updateData({ variant: e.target.value as ButtonVariant })
      },
    },
  }
}

const ButtonContext = createContext<ButtonApi | null>(null)

/** The `ButtonApi` provided by `Button.Root`, for replacement parts. @experimental */
export function useButtonContext(): ButtonApi {
  const value = useContext(ButtonContext)
  if (!value) throw new Error('@penline/button: Button parts must be rendered inside <Button.Root>')
  return value
}

/** @experimental */
export interface ButtonPartProps {
  className?: string
}

/** @experimental */
export interface ButtonRootProps {
  value: ButtonApi
  className?: string
  children?: ReactNode
}

/**
 * The parts of the button view. `Root` is `<div data-penline-button-view data-selected?>` and provides
 * the `ButtonApi`; `Button` the rendered control (`<a role="button" href>` with an href, else
 * `<button type="button">`); `Editor` the inline editor, rendered only while selected, holding
 * `LabelInput`, `HrefInput` and `VariantSelect` (controls carry `data-editor-ignore`).
 * @experimental Level 3 customization API; may change without a deprecation cycle.
 */
export const Button = {
  Root({ value, className, children }: ButtonRootProps) {
    return (
      <ButtonContext.Provider value={value}>
        <div data-penline-button-view="" {...dataAttrs({ selected: value.selected })} className={className}>
          {children}
        </div>
      </ButtonContext.Provider>
    )
  },
  Button({ className }: ButtonPartProps) {
    const { label, href, variant, onClick } = useButtonContext()
    return href !== undefined ? (
      <a data-penline-button="" role="button" href={href} data-variant={variant} className={className} onClick={onClick} onAuxClick={onClick} draggable={false}>
        {label}
      </a>
    ) : (
      <button data-penline-button="" type="button" data-variant={variant} className={className} onClick={onClick} onAuxClick={onClick} draggable={false}>
        {label}
      </button>
    )
  },
  Editor({ className, children }: ButtonPartProps & { children?: ReactNode }) {
    const { selected } = useButtonContext()
    return selected ? (
      <div data-penline-button-editor="" data-editor-ignore="" className={className}>
        {children}
      </div>
    ) : null
  },
  LabelInput({ className }: ButtonPartProps) {
    const { labelProps } = useButtonContext()
    return <input {...labelProps} placeholder="Label" className={className} />
  },
  HrefInput({ className }: ButtonPartProps) {
    const { hrefProps } = useButtonContext()
    return <input {...hrefProps} placeholder="https://" className={className} />
  },
  VariantSelect({ className }: ButtonPartProps) {
    const { variantProps } = useButtonContext()
    return (
      <select {...variantProps} className={className}>
        <option value="primary">Primary</option>
        <option value="secondary">Secondary</option>
      </select>
    )
  },
}

type ButtonParts = {
  button: ComponentType<ButtonPartProps>
  editor: ComponentType<ButtonPartProps & { children?: ReactNode }>
  labelInput: ComponentType<ButtonPartProps>
  hrefInput: ComponentType<ButtonPartProps>
  variantSelect: ComponentType<ButtonPartProps>
}

export type ButtonViewProps = ButtonProps & ViewCustomization<ButtonParts>

/**
 * Default React node view of the button plugin: the button and, while node-selected, an inline editor
 * for its label, link and style. `parts` / `classNames` keys: `root`, `button`, `editor`, `labelInput`,
 * `hrefInput`, `variantSelect`. An `editor` part is rendered with the three inputs as children (the
 * parts it should show), so replacing it replaces the editor's layout only when it renders `children`.
 */
export function ButtonView({ parts, classNames, ...props }: ButtonViewProps) {
  const api = useButton(props)
  const P = resolveParts<ButtonParts>(
    {
      button: Button.Button,
      editor: Button.Editor,
      labelInput: Button.LabelInput,
      hrefInput: Button.HrefInput,
      variantSelect: Button.VariantSelect,
    },
    parts,
  )
  return (
    <Button.Root value={api} className={classNames?.root}>
      {P.button && <P.button className={classNames?.button} />}
      {P.editor && (
        <P.editor className={classNames?.editor}>
          {P.labelInput && <P.labelInput className={classNames?.labelInput} />}
          {P.hrefInput && <P.hrefInput className={classNames?.hrefInput} />}
          {P.variantSelect && <P.variantSelect className={classNames?.variantSelect} />}
        </P.editor>
      )}
    </Button.Root>
  )
}
