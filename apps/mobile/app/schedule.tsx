import { quickEvent, type ScheduleItem, type ScheduleSnapshot } from '@pitter/protocol'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import {
  dailyJobs,
  dayEntries,
  dayIn,
  entryKind,
  filterEntries,
  FILTERS,
  foundDays,
  overdue,
  sameItem,
  toggled,
  type Entry,
  type Filter,
} from '../src/state/schedule'
import { AgendaCard, eventHref, FoundCard, JobCard, useKindColor } from '../src/ui/agenda'
import { useGo } from '../src/ui/columns'
import { Field } from '../src/ui/field'
import { fullDate, Month } from '../src/ui/month'
import { Button, Card, Note, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useNow } from '../src/ui/use-now'
import { saveProblem, useGoogle, useSchedule } from '../src/ui/use-schedule'
import { Problem } from '../src/ui/workflow'

/** The schedule. Pick a day on the calendar and see that day's events and scheduled jobs. */
export default function Schedule() {
  const { data, failed } = useSchedule()
  return (
    <Screen back linked title={t('cal.title')}>
      {data ? <Body data={data} /> : failed ? <Note>{t('cal.loadFail')}</Note> : <Waiting />}
    </Screen>
  )
}

function Body({ data }: { data: ScheduleSnapshot }) {
  const { lists, phase } = useConnection()
  const { source } = useSchedule()
  const go = useGo()
  const color = useKindColor()
  const today = dayIn(useNow(), data.zone)
  const [day, setDay] = useState(today)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [typing, setTyping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const google = useGoogle(source?.api, day.slice(0, 7))
  const all: Entry[] = [
    ...data.items.map((item): Entry => ({ from: 'pitter', item })),
    ...google.events.map((event): Entry => ({ from: 'google', event })),
  ]
  const shown = filterEntries(all, filter, query)
  const here = dayEntries(shown, day)
  const term = query.trim().toLocaleLowerCase()
  const jobs =
    filter === 'all' || filter === 'agent'
      ? dailyJobs(lists).filter((j) => j.workflow.name.toLocaleLowerCase().includes(term))
      : []
  const late = !term && day === today ? overdue(shown, today) : []

  const toggle = (x: ScheduleItem, on: string) => {
    if (!source || busy) return
    setBusy(true)
    setProblem('')
    source.agenda
      .change((s) => {
        const now = s.items.find((i) => i.id === x.id)
        return now && sameItem({ ...now, done: x.done }, x) ? toggled(now, on) : undefined
      })
      .then(
        (r) => r === 'stale' && setProblem(t('cal.stale')),
        (e: unknown) => setProblem(saveProblem(e)),
      )
      .finally(() => setBusy(false))
  }
  const dots = (d: string) => {
    const kinds = new Set(
      dayEntries(shown, d)
        .filter((e) => e.from === 'google' || !e.item.done.includes(d))
        .map(entryKind),
    )
    if (jobs.length) kinds.add('agent')
    return [...kinds].map((k) => ({ color: color(k), name: t(`cal.${k}`) }))
  }
  const card = { zone: data.zone, off: busy || phase.kind !== 'connected', onToggle: toggle }
  return (
    <>
      {/* Collapse the calendar while searching, so the search field and the results fit above the keyboard. */}
      {!typing && !term && (
        <Card style={{ padding: SIZES['space.3'], marginBottom: SIZES['space.3'] }}>
          <Month day={day} today={today} dots={dots} onPick={setDay} />
        </Card>
      )}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ marginBottom: SIZES['space.3'], flexGrow: 0 }}
        contentContainerStyle={{ gap: SIZES['space.2'] }}
      >
        {FILTERS.map((f) => (
          <Button
            key={f}
            label={t(`cal.${f}`)}
            selected={filter === f}
            kind={filter === f ? 'primary' : 'secondary'}
            onPress={() => setFilter(f)}
          />
        ))}
      </ScrollView>
      <Field
        label={t('cal.search')}
        value={query}
        returnKeyType="search"
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onChangeText={setQuery}
      />
      <Problem>{problem || google.problem}</Problem>
      {term ? (
        <Found entries={shown} today={today} month={day.slice(0, 7)} google={!!google.status?.connected} />
      ) : (
        <>
          <SectionTitle>{fullDate(day)}</SectionTitle>
          {here.length > 0 ? (
            <AgendaCard entries={here} day={() => day} {...card} />
          ) : (
            jobs.length === 0 && <Text color="muted">{t('cal.empty')}</Text>
          )}
        </>
      )}
      <View style={{ marginTop: SIZES['space.3'] }}>
        <Button kind="primary" label={t('cal.new')} onPress={() => go(eventHref('new', { day }))} />
      </View>
      {jobs.length > 0 && (
        <>
          <SectionTitle>{t('cal.agent')}</SectionTitle>
          <JobCard jobs={jobs} day={day} zone={data.zone} />
        </>
      )}
      {late.length > 0 && (
        <>
          <SectionTitle>{t('cal.overdue')}</SectionTitle>
          <AgendaCard
            entries={late.map((item): Entry => ({ from: 'pitter', item }))}
            day={(e) => (e.from === 'pitter' ? e.item.date : e.event.date)}
            {...card}
          />
        </>
      )}
      <View style={{ marginTop: SIZES['space.6'], gap: SIZES['space.4'] }}>
        <Quick day={day} today={today} />
        {google.status?.available && !google.status.connected && (
          <Text kind="support" color="muted">
            {t('cal.googleOff')}
          </Text>
        )}
      </View>
    </>
  )
}

/** With a search text, show matches from every day instead of the chosen day. */
function Found(p: { entries: Entry[]; today: string; month: string; google: boolean }) {
  return (
    <>
      <SectionTitle>{t('cal.found')}</SectionTitle>
      {p.entries.length > 0 ? (
        <FoundCard found={foundDays(p.entries, p.today)} month={p.month} />
      ) : (
        <Text color="muted">{t('cal.notFound')}</Text>
      )}
      {p.google && (
        <Text kind="support" color="muted" style={{ marginTop: SIZES['space.2'] }}>
          {t('cal.googleMonth')}
        </Text>
      )}
    </>
  )
}

/** Type one line and the date and time are read from it to fill in a new event. Saving happens on the next screen. */
function Quick({ day, today }: { day: string; today: string }) {
  const go = useGo()
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const read = () => {
    if (!text.trim()) return
    const parsed = quickEvent(text, today, day)
    setBad(!parsed)
    if (!parsed) return
    setText('')
    const { date, title, time, repeat, tags } = parsed
    go(eventHref('new', { day: date, title, time, repeat, tags: tags.join(', ') }))
  }
  return (
    <Field
      label={t('cal.quick')}
      placeholder={t('cal.quickHint')}
      value={text}
      maxLength={380}
      returnKeyType="next"
      onChangeText={(v) => {
        setText(v)
        setBad(false)
      }}
      onSubmitEditing={read}
      {...(bad ? { hint: t('cal.quickBad') } : {})}
    />
  )
}
