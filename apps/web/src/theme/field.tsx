import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from 'react-aria-components/Button'
import { Group } from 'react-aria-components/Group'
import { Input } from 'react-aria-components/Input'
import { Label } from 'react-aria-components/Label'
import { NumberField } from 'react-aria-components/NumberField'
import { Popover, type PopoverProps } from 'react-aria-components/Popover'
import { Text, TextArea as Area, TextField } from 'react-aria-components/TextField'
import { insertEdit } from '../agent/use-markdown-keys.js'
import { applyMarkdownTextEdit, markdownKeyEdit } from '../agent/markdown-line-edits.js'
import { useI18n } from '../i18n/index.js'
import { UI_FONT } from './fonts.js'
import './form.css'

/** Props shared by every field. Without a visible label, name it with aria-label. */
export type FieldProps = {
  label?: string | undefined
  'aria-label'?: string | undefined
  hint?: ReactNode
  /** A button or text at the right end of the label row. */
  aside?: ReactNode
  disabled?: boolean | undefined
}

export function FieldLabel({ label, aside }: Pick<FieldProps, 'label' | 'aside'>) {
  if (!label) return null
  return (
    <div className="ui-label">
      <Label>{label}</Label>
      {aside}
    </div>
  )
}

export function FieldHint({ children }: { children: ReactNode }) {
  return (
    children && (
      <Text slot="description" className="ui-hint">
        {children}
      </Text>
    )
  )
}

/** Popover shell for lists and calendars. It is portaled to the body, so it sets the skin and font again. */
export function Pop({ className, ...p }: Omit<PopoverProps, 'className'> & { className?: string }) {
  return (
    <Popover offset={4} {...p} className={`kr ui-pop ${className ?? ''}`} style={{ fontFamily: UI_FONT }}>
      {p.children}
    </Popover>
  )
}

type TextProps = FieldProps & {
  value: string
  onChange(value: string): void
  placeholder?: string | undefined
  maxLength?: number
  required?: boolean
  autoFocus?: boolean
}

/** Turns off spell check and autofill for machine-read values such as addresses and paths. */
const RAW = { autoCapitalize: 'off', autoCorrect: 'off', autoComplete: 'off', spellCheck: false } as const

export function TextInput(
  p: TextProps & { raw?: boolean; type?: 'text' | 'password'; inputMode?: 'url' | 'email' | 'numeric' },
) {
  return (
    <TextField
      className="ui-field"
      aria-label={p['aria-label']}
      value={p.value}
      onChange={p.onChange}
      isDisabled={!!p.disabled}
      isRequired={!!p.required}
      validationBehavior="aria"
      // Lets the user type in the first field as soon as the dialog opens.
      autoFocus={!!p.autoFocus}
      {...(p.maxLength ? { maxLength: p.maxLength } : {})}
    >
      <FieldLabel label={p.label} aside={p.aside} />
      <Input
        className="ui-input"
        placeholder={p.placeholder}
        {...(p.raw ? RAW : {})}
        // Keeps the browser from offering to save this as the app's password.
        {...(p.type === 'password' ? { type: 'password', autoComplete: 'new-password' } : {})}
        {...(p.inputMode ? { inputMode: p.inputMode } : {})}
      />
      <FieldHint>{p.hint}</FieldHint>
    </TextField>
  )
}

/** A multiline field that grows with its text and continues list markers on Enter. */
export function TextArea(p: TextProps & { rows?: number; raw?: boolean }) {
  const { value, maxLength } = p
  const enter = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (p.raw || e.key !== 'Enter' || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    const box = e.currentTarget
    const edit = markdownKeyEdit(value, box.selectionStart, box.selectionEnd, 'Enter', true)
    if (!edit) return
    const next = applyMarkdownTextEdit(value, edit)
    if (maxLength && next.length > maxLength) return
    if (insertEdit(box, edit, next)) e.preventDefault()
  }
  const full = maxLength && value.length >= maxLength * 0.8
  return (
    <TextField
      className="ui-field"
      aria-label={p['aria-label']}
      value={value}
      onChange={p.onChange}
      isDisabled={!!p.disabled}
      isRequired={!!p.required}
      validationBehavior="aria"
      autoFocus={!!p.autoFocus}
      {...(maxLength ? { maxLength } : {})}
    >
      <FieldLabel label={p.label} aside={p.aside} />
      <Area
        className={p.raw ? 'ui-input mono' : 'ui-input'}
        rows={p.rows ?? 3}
        placeholder={p.placeholder}
        onKeyDown={enter}
        {...(p.raw ? RAW : {})}
      />
      <FieldHint>{p.hint}</FieldHint>
      {full && (
        <span className="ui-hint ui-count" data-full={value.length >= maxLength || undefined}>
          {value.length.toLocaleString()} / {maxLength.toLocaleString()}
        </span>
      )}
    </TextField>
  )
}

export function NumberInput(
  p: FieldProps & {
    value: number | undefined
    onChange(value: number | undefined): void
    min: number
    max: number
    placeholder?: string | undefined
  },
) {
  const { t } = useI18n()
  // The library reports on blur. Also report while typing so the save button enables at once.
  const typed = useRef<number | undefined>(p.value)
  const tell = (n: number | undefined) => {
    if (n === typed.current && n === p.value) return
    typed.current = n
    p.onChange(n)
  }
  return (
    <NumberField
      className="ui-field"
      aria-label={p['aria-label']}
      value={p.value ?? NaN}
      onChange={(n) => tell(Number.isNaN(n) ? undefined : n)}
      minValue={p.min}
      maxValue={p.max}
      isDisabled={!!p.disabled}
      formatOptions={{ useGrouping: false, maximumFractionDigits: 0 }}
    >
      <FieldLabel label={p.label} aside={p.aside} />
      <Group className="ui-input ui-number">
        <Input
          placeholder={p.placeholder}
          onInput={(e) => {
            const text = e.currentTarget.value
            const n = Number(text)
            if (!text) tell(undefined)
            else if (Number.isInteger(n) && n >= p.min && n <= p.max) tell(n)
          }}
        />
        <Button slot="decrement" aria-label={t('field.less')}>
          −
        </Button>
        <Button slot="increment" aria-label={t('field.more')}>
          +
        </Button>
      </Group>
      <FieldHint>{p.hint}</FieldHint>
    </NumberField>
  )
}
