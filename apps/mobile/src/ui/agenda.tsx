import type { ScheduleItem } from '@pitter/protocol'
import { ticketKey } from '@pitter/protocol'
import type { Href } from 'expo-router'
import { Pressable, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { entryKind, groupsOf, ranOn, runsFor, startOn, targetName, type DailyJob, type Entry } from '../state/schedule'
import { RUN_SHAPE } from '../state/workflows'
import { useGo } from './columns'
import { Mark } from './field'
import { dateText } from './month'
import { Card, Row, StatusLabel } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { runHref, runStatus, workflowHref } from './workflow'

export function useKindColor(): (kind: ReturnType<typeof entryKind>) => string {
  const c = useColors()
  return (kind) => ({ personal: c.muted, tickets: c.work, agent: c.accentText, google: c.done })[kind]
}

/** The address that opens one event. day is the day chosen in the list. */
export const eventHref = (id: string, extra: Record<string, string> = {}): Href => ({
  pathname: '/event/[id]',
  params: { id, ...extra },
})

function Dot({ color }: { color: string }) {
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, marginHorizontal: 6 }} />
}

/** This day's events. For ones that can be marked done, tap the box in front. */
export function AgendaCard({
  entries,
  day,
  zone,
  off,
  onToggle,
}: {
  entries: Entry[]
  day: (e: Entry) => string
  zone: string
  off: boolean
  onToggle(x: ScheduleItem, day: string): void
}) {
  return (
    <Card>
      {entries.map((e, i) =>
        e.from === 'google' ? (
          <GoogleRow key={`g${e.event.id}`} entry={e} day={day(e)} first={i === 0} />
        ) : (
          <ItemRow
            key={e.item.id}
            item={e.item}
            day={day(e)}
            zone={zone}
            first={i === 0}
            off={off}
            onToggle={onToggle}
          />
        ),
      )}
    </Card>
  )
}

function GoogleRow({ entry, day, first }: { entry: Entry & { from: 'google' }; day: string; first: boolean }) {
  const go = useGo()
  const color = useKindColor()
  const e = entry.event
  const start = startOn(entry, day)
  const end = day === e.lastDate ? e.end : ''
  const when = `${start || t('cal.allDay')}${start && end ? ` – ${end}` : ''} · ${t('cal.google')}`
  return (
    <Row
      first={first}
      label={`${e.title}, ${when}`}
      onPress={() => go(eventHref(e.id, { from: 'google', month: day.slice(0, 7) }))}
    >
      <Dot color={color('google')} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text color="strong">{e.title}</Text>
        <Text kind="caption" color="muted">
          {when}
        </Text>
      </View>
    </Row>
  )
}

/** Events that were found. They may be on other days, so the date is shown too. month is the month Google events were fetched for. */
export function FoundCard({ found, month }: { found: { entry: Entry; day: string }[]; month: string }) {
  const go = useGo()
  const color = useKindColor()
  return (
    <Card>
      {found.map(({ entry: e, day }, i) => {
        const { id, title } = e.from === 'google' ? e.event : e.item
        const when = `${dateText(day, { dateStyle: 'medium' })} · ${startOn(e, day) || t('cal.allDay')}`
        return (
          <Row
            key={`${e.from}${id}`}
            first={i === 0}
            label={`${title}, ${when}`}
            onPress={() => go(eventHref(id!, e.from === 'google' ? { from: 'google', month } : { day }))}
          >
            <Dot color={color(entryKind(e))} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text color="strong">{title}</Text>
              <Text kind="caption" color="muted">
                {when}
              </Text>
            </View>
          </Row>
        )
      })}
    </Card>
  )
}

/** When it is, how it repeats, and what it is linked to. */
function useAbout(x: ScheduleItem, day: string): string {
  const { lists } = useConnection()
  const ticket = lists.tickets?.find((k) => k.id === x.ticketId)
  const target = (x.memberId || x.workflowId) && (targetName(lists, x) ?? t('cal.goneTarget'))
  return [
    day === x.date || x.repeat !== 'once' ? '' : x.date,
    `${x.time || t('cal.allDay')}${x.end ? ` – ${x.end}` : ''}`,
    x.repeat === 'once' ? '' : t(`cal.${x.repeat}`),
    x.ticketId ? (ticket ? ticketKey(ticket) : t('cal.goneTicket')) : '',
    target,
    ...groupsOf(x),
  ]
    .filter(Boolean)
    .join(' · ')
}

function ItemRow({
  item: x,
  day,
  zone,
  first,
  off,
  onToggle,
}: {
  item: ScheduleItem
  day: string
  zone: string
  first: boolean
  off: boolean
  onToggle(x: ScheduleItem, day: string): void
}) {
  const colors = useColors()
  const go = useGo()
  const { lists } = useConnection()
  const done = x.done.includes(day)
  const about = useAbout(x, day)
  const run = ranOn(runsFor(lists, x.id ?? ''), day, zone)
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.lineSubtle,
      }}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={`${t('cal.done')}, ${x.title}`}
        accessibilityState={{ checked: done, disabled: off }}
        disabled={off}
        onPress={() => onToggle(x, day)}
        style={{ width: 52, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }}
      >
        <Mark on={done} square />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[x.title, about, run && runStatus(run)].filter(Boolean).join(', ')}
        onPress={() => go(eventHref(x.id!, { day }))}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: 64,
          justifyContent: 'center',
          gap: 2,
          paddingVertical: SIZES['space.3'],
          paddingRight: SIZES['space.4'],
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text color={done ? 'muted' : 'strong'} style={done && { textDecorationLine: 'line-through' }}>
          {x.title}
        </Text>
        <Text kind="caption" color="muted">
          {about}
        </Text>
      </Pressable>
      {run && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('cal.history')}, ${runStatus(run)}`}
          onPress={() => go(runHref(run.id))}
          style={{ minHeight: SIZES['size.touch'], justifyContent: 'center', paddingRight: SIZES['space.4'] }}
        >
          <StatusLabel status={RUN_SHAPE[run.status]} text={runStatus(run)} />
        </Pressable>
      )}
    </View>
  )
}

/** What enabled workflows start by themselves each day. */
export function JobCard({ jobs, day, zone }: { jobs: DailyJob[]; day: string; zone: string }) {
  const go = useGo()
  const { lists } = useConnection()
  const color = useKindColor()
  return (
    <Card>
      {jobs.map((j, i) => {
        const run = ranOn(
          (lists.workflows?.runs ?? []).filter(
            (r) => r.workflowId === j.workflow.id && r.trigger === `Daily ${j.time}`,
          ),
          day,
          zone,
        )
        const when = `${j.time} · ${t('cal.daily')}`
        return (
          <Row
            key={j.id}
            first={i === 0}
            label={[j.workflow.name, when, run && runStatus(run)].filter(Boolean).join(', ')}
            onPress={() => go(run ? runHref(run.id) : workflowHref(j.workflow.id))}
          >
            <Dot color={color('agent')} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text color="strong">{j.workflow.name}</Text>
              <Text kind="caption" color="muted">
                {when}
              </Text>
            </View>
            {run && <StatusLabel status={RUN_SHAPE[run.status]} text={runStatus(run)} />}
          </Row>
        )
      })}
    </Card>
  )
}
