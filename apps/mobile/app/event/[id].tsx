import type { ScheduleItem } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import {
  blankForm,
  calendarFieldsOf,
  dayIn,
  eventProblem,
  formOfEntry,
  itemOf,
  runsFor,
  sameItem,
  targetOptions,
  ticketOptions,
  type Entry,
  type EventForm,
  type FormProblem,
  type Option,
} from '../../src/state/schedule'
import { Check, Field, Picker } from '../../src/ui/field'
import { dateText, Month } from '../../src/ui/month'
import { Button, Card, Note, Screen, SectionTitle, Waiting } from '../../src/ui/parts'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { googleProblem, saveProblem, useGoogle, useSchedule } from '../../src/ui/use-schedule'
import { Problem, RunCard } from '../../src/ui/workflow'

type Params = {
  id: string
  /** If google, it is a Google event. */
  from?: string
  month?: string
  day?: string
  title?: string
  time?: string
  repeat?: string
  tags?: string
}
const REPEATS = ['once', 'daily', 'weekly', 'monthly'] as const

/** Creates or edits one event. If id is new, it is a new event. */
export default function EventScreen() {
  const p = useLocalSearchParams<Params>()
  const { source, data, failed } = useSchedule()
  const google = useGoogle(source?.api, (p.month ?? p.day ?? '').slice(0, 7))
  const entry = ((): Entry | undefined => {
    if (p.from !== 'google') {
      const item = data?.items.find((x) => x.id === p.id)
      return item && { from: 'pitter', item }
    }
    const event = google.events.find((x) => x.id === p.id)
    return event && { from: 'google', event }
  })()
  const fresh = p.id === 'new'
  if (data && (fresh || entry))
    return (
      <Editor
        entry={entry}
        zone={data.zone}
        connected={!!google.status?.connected}
        start={fresh ? startOf(p, data.zone) : undefined}
      />
    )
  const loaded = p.from === 'google' ? !!google.status : !!data
  return (
    <Screen back linked title={t('cal.title')}>
      {google.problem ? <Note>{google.problem}</Note> : null}
      {loaded ? <Note>{t('cal.gone')}</Note> : failed ? <Note>{t('cal.loadFail')}</Note> : <Waiting />}
    </Screen>
  )
}

const startOf = (p: Params, zone: string): EventForm => ({
  ...blankForm(p.day ?? dayIn(Date.now(), zone)),
  title: p.title ?? '',
  time: p.time ?? '',
  repeat: REPEATS.find((r) => r === p.repeat) ?? 'once',
  tags: p.tags ?? '',
})

function Editor({
  entry: latest,
  zone,
  connected,
  start,
}: {
  entry: Entry | undefined
  zone: string
  /** A Google account is connected. */
  connected: boolean
  start: EventForm | undefined
}) {
  const { lists } = useConnection()
  // Do not change the fields if the list changes while editing. Compare when saving.
  const [entry] = useState(latest)
  const [form, setForm] = useState<EventForm>(() => start ?? formOfEntry(entry!))
  const [toGoogle, setToGoogle] = useState(entry?.from === 'google')
  const event = entry?.from === 'google' ? entry.event : undefined
  const saver = useSaver(entry)
  const locked = saver.busy || !!event?.locked
  const bad = eventProblem(form, toGoogle, lists.workflows?.workflows ?? [])
  const set = (x: Partial<EventForm>) => setForm({ ...form, ...x })
  return (
    <Screen back linked title={t(entry ? 'cal.edit' : 'cal.new')} subtitle={event ? t('cal.googleMain') : undefined}>
      <View style={{ gap: SIZES['space.4'] }}>
        {!entry && connected && <Where google={toGoogle} onPick={setToGoogle} />}
        <Hints entry={entry} />
        <Common form={form} locked={locked} repeats={!event} zone={zone} set={set} />
        {!toGoogle && <Links form={form} locked={locked} set={set} />}
        <Bad bad={form.title === '' && bad === 'title' ? undefined : bad} />
        <Problem>{saver.problem}</Problem>
        {!event?.locked && (
          <Buttons
            label={t(form.target && !toGoogle ? 'cal.saveJob' : 'cal.save')}
            entry={entry}
            busy={saver.busy}
            off={saver.off}
            bad={!!bad}
            onSave={() => saver.save(form, toGoogle)}
            onRemove={saver.remove}
          />
        )}
      </View>
      <History entry={entry} />
    </Screen>
  )
}

/** Chooses whether a new event goes to Pitter or Google. */
function Where({ google, onPick }: { google: boolean; onPick(google: boolean): void }) {
  return (
    <Picker
      label={t('cal.where')}
      value={google ? 'google' : 'pitter'}
      options={[
        { id: 'pitter', label: 'Pitter' },
        { id: 'google', label: t('cal.googleMain') },
      ]}
      onPick={(id) => onPick(id === 'google')}
    />
  )
}

const Bad = ({ bad }: { bad: FormProblem | undefined }) => bad && <Problem>{t(`cal.bad.${bad}`)}</Problem>

/** The runs this event started. */
function History({ entry }: { entry: Entry | undefined }) {
  const { lists } = useConnection()
  const now = useNow()
  const runs = entry?.from === 'pitter' ? runsFor(lists, entry.item.id ?? '') : []
  if (!runs.length) return null
  return (
    <>
      <SectionTitle>{t('cal.history')}</SectionTitle>
      <RunCard runs={runs} now={now} />
    </>
  )
}

/** Saves and deletes. On success, goes back to the previous screen. */
function useSaver(entry: Entry | undefined) {
  const { phase } = useConnection()
  const { source } = useSchedule()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const off = busy || !source || phase.kind !== 'connected'
  const base = entry?.from === 'pitter' ? entry.item : undefined
  const event = entry?.from === 'google' ? entry.event : undefined
  const run = async (work: (s: NonNullable<typeof source>) => Promise<unknown>, why: (e: unknown) => string) => {
    if (off) return
    setBusy(true)
    setProblem('')
    try {
      if ((await work(source)) === 'stale') setProblem(t('cal.stale'))
      else router.back()
    } catch (e) {
      setProblem(why(e))
    } finally {
      setBusy(false)
    }
  }
  const save = (form: EventForm, toGoogle: boolean) => {
    if (!toGoogle) return void run(({ agenda }) => agenda.change(changeOf(base, () => itemOf(form, base))), saveProblem)
    const fields = calendarFieldsOf(form)
    void run(
      ({ api }) =>
        api.write(
          event
            ? { type: 'update', id: event.id, version: event.version, event: fields }
            : { type: 'create', event: fields },
        ),
      googleProblem,
    )
  }
  const remove = () => {
    if (event)
      return void run(({ api }) => api.write({ type: 'delete', id: event.id, version: event.version }), googleProblem)
    const id = base?.id
    if (id) void run(({ agenda }) => agenda.change(changeOf(base, () => ({ remove: id }))), saveProblem)
  }
  return { busy, off, problem, save, remove }
}

/** Save and delete. Delete asks once more. */
function Buttons({
  label,
  entry,
  busy,
  off,
  bad,
  onSave,
  onRemove,
}: {
  label: string
  entry: Entry | undefined
  busy: boolean
  off: boolean
  bad: boolean
  onSave(): void
  onRemove(): void
}) {
  const [removing, setRemoving] = useState(false)
  const series = entry?.from === 'pitter' && entry.item.repeat !== 'once'
  return (
    <>
      <Button kind="primary" label={label} busy={busy} disabled={off || bad} onPress={onSave} />
      {entry && !removing && <Button label={t('cal.remove')} disabled={off} onPress={() => setRemoving(true)} />}
      {removing && <Remove series={series} off={off} onNo={() => setRemoving(false)} onYes={onRemove} />}
    </>
  )
}

/** Change it only if the event being edited is still the same. A new event has nothing to compare with. */
const changeOf =
  <T,>(base: ScheduleItem | undefined, make: () => T) =>
  (s: { items: ScheduleItem[] }): T | undefined =>
    !base ||
    sameItem(
      s.items.find((x) => x.id === base.id),
      base,
    )
      ? make()
      : undefined

function Hints({ entry }: { entry: Entry | undefined }) {
  const text =
    entry?.from === 'google'
      ? entry.event.locked
        ? t('cal.googleLocked')
        : entry.event.recurring
          ? t('cal.googleOne')
          : ''
      : entry && entry.item.repeat !== 'once'
        ? t('cal.series')
        : ''
  if (!text) return null
  return (
    <Text kind="support" color="muted">
      {text}
    </Text>
  )
}

type Part = { form: EventForm; locked: boolean; set(x: Partial<EventForm>): void }

/** The fields that both Pitter and Google events have. */
function Common({ form, locked, repeats, zone, set }: Part & { repeats: boolean; zone: string }) {
  return (
    <>
      <Field
        label={t('cal.name')}
        value={form.title}
        maxLength={200}
        editable={!locked}
        onChangeText={(title) => set({ title })}
      />
      <DateField day={form.date} zone={zone} disabled={locked} onPick={(date) => set({ date })} />
      <View style={{ flexDirection: 'row', gap: SIZES['space.3'] }}>
        <View style={{ flex: 1 }}>
          <Field
            label={t('cal.start')}
            value={form.time}
            placeholder="09:00"
            maxLength={5}
            keyboardType="numbers-and-punctuation"
            selectTextOnFocus
            editable={!locked}
            onChangeText={(time) => set(time.trim() ? { time } : { time: '', end: '', alert: false })}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Field
            label={t('cal.end')}
            value={form.end}
            placeholder="10:00"
            maxLength={5}
            keyboardType="numbers-and-punctuation"
            selectTextOnFocus
            editable={!locked}
            onChangeText={(end) => set({ end })}
          />
        </View>
      </View>
      <Text kind="support" color="muted">
        {t('cal.timeHint')}
      </Text>
      {repeats && (
        <Picker
          label={t('cal.repeat')}
          value={form.repeat}
          disabled={locked}
          options={REPEATS.map((r) => ({ id: r, label: t(`cal.${r}`) }))}
          onPick={(id) => set({ repeat: REPEATS.find((r) => r === id) ?? 'once' })}
        />
      )}
      <Field
        label={t('cal.note')}
        value={form.note}
        multiline
        maxLength={4000}
        editable={!locked}
        onChangeText={(note) => set({ note })}
      />
    </>
  )
}

/** If the choice is not in the list (deleted or turned off), add a row that says so. */
const withNow = (none: string, gone: string, value: string, options: Option[]): Option[] => [
  { id: '', label: none },
  ...(value && !options.some((o) => o.id === value) ? [{ id: value, label: gone }] : []),
  ...options,
]

/** The fields only Pitter events have: reminder, ticket, task to hand off, list and tags. */
function Links({ form, locked, set }: Part) {
  const { lists } = useConnection()
  return (
    <>
      <Card>
        <Check
          first
          label={t('cal.alert')}
          on={form.alert}
          disabled={locked || !form.time.trim()}
          onPress={() => set({ alert: !form.alert })}
        />
      </Card>
      <Picker
        label={t('cal.ticket')}
        value={form.ticketId}
        disabled={locked}
        options={withNow(t('cal.noTicket'), t('cal.goneTicket'), form.ticketId, ticketOptions(lists))}
        onPick={(ticketId) => set({ ticketId })}
      />
      <Picker
        label={t('cal.target')}
        value={form.target}
        disabled={locked}
        options={withNow(t('cal.noTarget'), t('cal.goneTarget'), form.target, targetOptions(lists))}
        onPick={(target) => set({ target })}
      />
      {form.target !== '' && (
        <Text kind="support" color="muted">
          {t(form.target.startsWith('flow:') ? 'cal.flowHelp' : 'cal.memberHelp')}
        </Text>
      )}
      <Field
        label={t('cal.list')}
        value={form.list}
        maxLength={40}
        editable={!locked}
        onChangeText={(list) => set({ list })}
      />
      <Field
        label={t('cal.tags')}
        hint={t('cal.tagsHint')}
        value={form.tags}
        autoCapitalize="none"
        editable={!locked}
        onChangeText={(tags) => set({ tags })}
      />
    </>
  )
}

/** A date field that expands into a calendar when tapped. */
function DateField({
  day,
  zone,
  disabled,
  onPick,
}: {
  day: string
  zone: string
  disabled: boolean
  onPick(day: string): void
}) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const today = dayIn(useNow(), zone)
  const text = dateText(day, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="section">{t('cal.date')}</Text>
      <View
        style={{
          borderWidth: 1,
          borderColor: colors.lineControl,
          borderRadius: SIZES['radius.control'],
          backgroundColor: colors.card,
          padding: open ? SIZES['space.2'] : 0,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('cal.date')}, ${text}`}
          accessibilityState={{ expanded: open, disabled }}
          disabled={disabled}
          onPress={() => setOpen(!open)}
          style={{
            minHeight: SIZES['size.touch'],
            justifyContent: 'center',
            paddingHorizontal: SIZES['space.3'],
            opacity: disabled ? 0.45 : 1,
          }}
        >
          <Text color="strong">{text}</Text>
        </Pressable>
        {open && <Month day={day} today={today} onPick={onPick} />}
      </View>
    </View>
  )
}

function Remove({ series, off, onNo, onYes }: { series: boolean; off: boolean; onNo(): void; onYes(): void }) {
  return (
    <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
      <Text kind="row-title" color="strong" accessibilityRole="header">
        {t('cal.removeTitle')}
      </Text>
      <Text kind="support" color="need">
        {t(series ? 'cal.removeSeries' : 'cal.removeBody')}
      </Text>
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
        <View style={{ flex: 1 }}>
          <Button label={t('changes.cancel')} onPress={onNo} />
        </View>
        <View style={{ flex: 1 }}>
          <Button kind="danger" label={t('cal.remove')} disabled={off} onPress={onYes} />
        </View>
      </View>
    </Card>
  )
}
