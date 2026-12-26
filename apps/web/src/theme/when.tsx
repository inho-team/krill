import { parseDate, parseTime } from '@internationalized/date'
import { useRef, useState } from 'react'
import { Button } from 'react-aria-components/Button'
import {
  Calendar,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  CalendarHeading,
} from 'react-aria-components/Calendar'
import { DateInput, DatePicker, DateSegment } from 'react-aria-components/DatePicker'
import { DialogTrigger } from 'react-aria-components/Dialog'
import { Group } from 'react-aria-components/Group'
import { ListBox, ListBoxItem } from 'react-aria-components/ListBox'
import { TimeField } from 'react-aria-components/TimeField'
import { useI18n } from '../i18n/index.js'
import { FieldHint, FieldLabel, Pop, type FieldProps } from './field.js'
import { CalendarIcon, ChevronLeft, ClockIcon, CloseIcon, ForwardIcon } from './icons.js'

type Props = FieldProps & {
  value: string
  onChange(value: string): void
  required?: boolean
}

/** A date field. The value is YYYY-MM-DD or empty. Type digits or pick from the calendar. */
export function DateField(p: Props) {
  const { t } = useI18n()
  return (
    <DatePicker
      className="ui-field"
      aria-label={p['aria-label']}
      value={p.value ? parseDate(p.value) : null}
      onChange={(d) => p.onChange(d?.toString() ?? '')}
      isDisabled={!!p.disabled}
      isRequired={!!p.required}
      validationBehavior="aria"
      shouldForceLeadingZeros
    >
      <FieldLabel label={p.label} aside={p.aside} />
      <Group className="ui-input ui-when">
        <DateInput>{(s) => <DateSegment segment={s} />}</DateInput>
        <Button aria-label={t('field.calendar')}>
          <CalendarIcon size={15} />
        </Button>
      </Group>
      <FieldHint>{p.hint}</FieldHint>
      <Pop placement="bottom start">
        <Calendar className="ui-calendar">
          <header>
            <Button slot="previous">
              <ChevronLeft size={14} />
            </Button>
            <CalendarHeading />
            <Button slot="next">
              <ForwardIcon size={14} />
            </Button>
          </header>
          <CalendarGrid weekdayStyle="short">
            <CalendarGridHeader>{(d) => <CalendarHeaderCell>{d}</CalendarHeaderCell>}</CalendarGridHeader>
            <CalendarGridBody>{(d) => <CalendarCell date={d} />}</CalendarGridBody>
          </CalendarGrid>
        </Calendar>
      </Pop>
    </DatePicker>
  )
}

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

/** With nothing picked yet, the list opens at morning, not midnight. */
function showMorning(list: HTMLDivElement | null) {
  if (!list) return
  requestAnimationFrame(() => {
    const row = list.querySelector<HTMLElement>('[data-key="09:00"]')
    if (row) list.scrollTop = row.offsetTop - list.offsetTop
  })
}

/** A time field. The value is HH:mm or empty. Type digits or pick from a half-hour list. */
export function TimeInput(p: Props & { /** Offer only times after this one. */ after?: string }) {
  const { t } = useI18n()
  const box = useRef<HTMLDivElement>(null)
  const { after = '' } = p
  const [open, setOpen] = useState(false)
  return (
    <TimeField
      className="ui-field"
      aria-label={p['aria-label']}
      value={p.value ? parseTime(p.value) : null}
      onChange={(v) => p.onChange(v?.toString().slice(0, 5) ?? '')}
      hourCycle={24}
      shouldForceLeadingZeros
      isDisabled={!!p.disabled}
      isRequired={!!p.required}
      validationBehavior="aria"
    >
      <FieldLabel label={p.label} aside={p.aside} />
      <div ref={box} className="ui-input ui-when" data-disabled={p.disabled || undefined}>
        <DateInput>{(s) => <DateSegment segment={s} />}</DateInput>
        {p.value && !p.required && !p.disabled && (
          <Button aria-label={t('field.clear')} onPress={() => p.onChange('')}>
            <CloseIcon size={11} stroke={2.4} />
          </Button>
        )}
        <DialogTrigger isOpen={open} onOpenChange={setOpen}>
          <Button aria-label={t('field.times')} isDisabled={!!p.disabled}>
            <ClockIcon size={15} />
          </Button>
          <Pop className="ui-times" placement="bottom start" triggerRef={box}>
            <ListBox
              className="ui-options"
              aria-label={t('field.times')}
              autoFocus
              ref={p.value || after ? null : showMorning}
              selectionMode="single"
              selectedKeys={p.value ? [p.value] : []}
              onSelectionChange={(keys) => {
                const [time] = keys as Set<string>
                if (time) p.onChange(time)
                setOpen(false)
              }}
            >
              {HALF_HOURS.filter((x) => x > after).map((x) => (
                <ListBoxItem key={x} id={x} textValue={x} className="ui-option">
                  {x}
                </ListBoxItem>
              ))}
            </ListBox>
          </Pop>
        </DialogTrigger>
      </div>
      <FieldHint>{p.hint}</FieldHint>
    </TimeField>
  )
}
