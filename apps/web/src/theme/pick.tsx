import { useRef, useState, type ReactNode } from 'react'
import { Autocomplete } from 'react-aria-components/Autocomplete'
import { Button } from 'react-aria-components/Button'
import { ComboBox } from 'react-aria-components/ComboBox'
import { Header } from 'react-aria-components/Header'
import { Input } from 'react-aria-components/Input'
import { ListBox, ListBoxItem, ListBoxSection } from 'react-aria-components/ListBox'
import { SearchField } from 'react-aria-components/SearchField'
import { Select as Root, SelectValue } from 'react-aria-components/Select'
import { useI18n } from '../i18n/index.js'
import { FieldHint, FieldLabel, Pop, type FieldProps } from './field.js'
import { finds } from './find.js'
import { CheckIcon, ChevronDown, SearchIcon } from './icons.js'

export type Option = {
  value: string
  label: string
  /** Muted text beside the label. Search matches it too. */
  sub?: string | undefined
  icon?: ReactNode
  disabled?: boolean
}
export type OptionGroup = { label: string; options: Option[] }

/** Lists short enough to scan at a glance get no search box. */
const SEARCH_FROM = 6

// The empty value must be selectable, but the library cannot use an empty key.
const keyOf = (value: string) => 'v:' + value
const valueOf = (key: unknown) => String(key).slice(2)

const isGroup = (x: Option | OptionGroup): x is OptionGroup => 'options' in x

const face = (o: Option) => (
  <>
    {o.icon}
    <span>{o.label}</span>
    {o.sub && <small>{o.sub}</small>}
  </>
)

const item = (o: Option) => (
  <ListBoxItem
    key={o.value}
    id={keyOf(o.value)}
    textValue={o.sub ? `${o.label} ${o.sub}` : o.label}
    isDisabled={!!o.disabled}
    className="ui-option"
  >
    {({ isSelected }) => (
      <>
        {face(o)}
        {isSelected && <CheckIcon size={14} />}
      </>
    )}
  </ListBoxItem>
)

function Picked({ now, placeholder }: { now: Option | undefined; placeholder: string | undefined }) {
  return (
    <SelectValue className="ui-picked">{now ? face(now) : <span className="ui-blank">{placeholder}</span>}</SelectValue>
  )
}

/** A select. Long lists get a search box on top. */
export function Select<T extends string>(
  p: FieldProps & {
    value: T
    onChange(value: T): void
    options: (Option | OptionGroup)[]
    placeholder?: string | undefined
    /** One action pinned below the list. */
    foot?: { label: string; run(): void }
    large?: boolean
    /** Sized for a settings row: as wide as its text in a row, full width in a stacked form. */
    compact?: boolean
  },
) {
  const { t } = useI18n()
  // A modal dialog makes everything outside it inert, including lists portaled to the body.
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const all = p.options.flatMap((x) => (isGroup(x) ? x.options : [x]))
  const now = all.find((x) => x.value === p.value)
  const list = (
    <ListBox className="ui-options" renderEmptyState={() => <p className="ui-none">{t('field.noMatch')}</p>}>
      {p.options.map((x) =>
        isGroup(x)
          ? x.options.length > 0 && (
              <ListBoxSection key={'group:' + x.label} id={'group:' + x.label}>
                <Header>{x.label}</Header>
                {x.options.map(item)}
              </ListBoxSection>
            )
          : item(x),
      )}
    </ListBox>
  )
  return (
    <Root
      className={p.compact ? 'ui-field ui-compact' : 'ui-field'}
      aria-label={p['aria-label']}
      value={now ? keyOf(now.value) : null}
      onChange={(k) => k !== null && p.onChange(valueOf(k) as T)}
      isDisabled={!!p.disabled}
      isOpen={!!container}
      onOpenChange={(on) => {
        const trigger = button.current
        // The library does not see a disabled fieldset around the field.
        setContainer(
          on && trigger && !trigger.matches(':disabled') ? (trigger.closest('dialog') ?? document.body) : null,
        )
      }}
    >
      <FieldLabel label={p.label} aside={p.aside} />
      <Button ref={button} data-value={p.value} className={p.large ? 'ui-input ui-pick large' : 'ui-input ui-pick'}>
        <Picked now={now} placeholder={p.placeholder} />
        <ChevronDown size={12} />
      </Button>
      <FieldHint>{p.hint}</FieldHint>
      <Pop
        {...(container?.tagName === 'DIALOG' && { UNSTABLE_portalContainer: container })}
        {...(p.compact ? { className: 'ui-wide', placement: 'bottom end' as const } : {})}
      >
        {all.length < SEARCH_FROM ? (
          list
        ) : (
          <Autocomplete filter={finds}>
            <SearchField className="ui-search" aria-label={t('field.search')} autoFocus>
              <SearchIcon size={14} />
              <Input placeholder={t('field.search')} />
            </SearchField>
            {list}
          </Autocomplete>
        )}
        {p.foot && (
          <Button
            className="ui-foot"
            onPress={() => {
              setContainer(null)
              p.foot!.run()
            }}
          >
            {p.foot.label}
          </Button>
        )}
      </Pop>
    </Root>
  )
}

/** A field that takes free text or one of the earlier values. */
export function Suggest(
  p: FieldProps & {
    value: string
    onChange(value: string): void
    options: readonly string[]
    placeholder?: string | undefined
    maxLength?: number
  },
) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const open = useRef(false)
  return (
    <ComboBox
      className="ui-field"
      aria-label={p['aria-label']}
      allowsCustomValue
      menuTrigger="focus"
      onOpenChange={(on) => {
        open.current = on
      }}
      inputValue={p.value}
      onInputChange={p.onChange}
      defaultFilter={finds}
      isDisabled={!!p.disabled}
    >
      <FieldLabel label={p.label} aside={p.aside} />
      <div
        ref={box}
        className="ui-input ui-suggest"
        // While the list is open, Esc closes only the list. Dialogs ignore handled keys.
        onKeyDownCapture={(e) => {
          if (e.key === 'Escape' && open.current) e.preventDefault()
        }}
      >
        <Input placeholder={p.placeholder} {...(p.maxLength ? { maxLength: p.maxLength } : {})} />
        {p.options.length > 0 && (
          <Button aria-label={t('field.open')}>
            <ChevronDown size={12} />
          </Button>
        )}
      </div>
      <FieldHint>{p.hint}</FieldHint>
      <Pop triggerRef={box}>
        <ListBox className="ui-options">{p.options.map((x) => item({ value: x, label: x }))}</ListBox>
      </Pop>
    </ComboBox>
  )
}
