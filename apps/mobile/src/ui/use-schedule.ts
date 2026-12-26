import type { CalendarEvent, CalendarStatus, ScheduleSnapshot } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { RequestFailed, type Credentials } from '../connection/api'
import { schedule, type ScheduleApi } from '../connection/planning'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { Agenda, dayEntries, dayIn } from '../state/schedule'

type Source = { api: ScheduleApi; agenda: Agenda }
/** 연결마다 하나를 두어 목록과 고치는 화면이 같은 일정을 본다. 등록이 풀리면 함께 사라진다. */
const sources = new WeakMap<Credentials, Source>()
function sourceOf(c: Credentials): Source {
  let s = sources.get(c)
  if (!s) {
    const api = schedule(fetch, c)
    sources.set(c, (s = { api, agenda: new Agenda(api) }))
  }
  return s
}

const never = () => () => undefined
const nothing = () => undefined

/** 화면이 보이는 동안 일정을 새로 받는다. */
export function useSchedule(): { source: Source | undefined; data: ScheduleSnapshot | undefined; failed: boolean } {
  const { session } = useConnection()
  const source = session.kind === 'paired' ? sourceOf(session.credentials) : undefined
  const data = useSyncExternalStore(source?.agenda.subscribe ?? never, source?.agenda.get ?? nothing)
  const [failed, setFailed] = useState(false)
  useFocusEffect(
    useCallback(
      () =>
        source?.agenda.watch(
          (e) => {
            if (!(e instanceof RequestFailed)) throw e
            setFailed(true)
          },
          () => setFailed(false),
        ),
      [source],
    ),
  )
  return { source, data, failed }
}

/** Number of Pitter schedules today; undefined until loaded. Loads regardless of focus, because Home also appears in the list column. */
export function useTodayCount(now: number): number | undefined {
  const { session } = useConnection()
  const agenda = session.kind === 'paired' ? sourceOf(session.credentials).agenda : undefined
  const data = useSyncExternalStore(agenda?.subscribe ?? never, agenda?.get ?? nothing)
  useEffect(
    () =>
      agenda?.watch(
        (e) => {
          // Leave the count empty on failure. The schedule screen explains why.
          if (!(e instanceof RequestFailed)) throw e
        },
        () => undefined,
      ),
    [agenda],
  )
  return (
    data &&
    dayEntries(
      data.items.map((item) => ({ from: 'pitter', item })),
      dayIn(now, data.zone),
    ).length
  )
}

export function saveProblem(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  return e.reason === 'unreachable' ? t('cal.unknown') : t('cal.failed', { detail: e.detail ?? '' }).trim()
}

export function googleProblem(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.code === 'conflict') return t('cal.googleChanged')
  if (e.code === 'forbidden') return t('cal.googleAuth')
  return e.reason === 'unreachable' ? t('cal.unknown') : t('cal.googleFail')
}

export type Google = { status?: CalendarStatus; events: CalendarEvent[]; problem: string }

/** 그 달의 Google 일정. 화면으로 돌아올 때마다 다시 읽는다. */
export function useGoogle(api: ScheduleApi | undefined, month: string): Google {
  const [google, setGoogle] = useState<Google & { month: string }>({ events: [], problem: '', month })
  useFocusEffect(
    useCallback(() => {
      if (!api) return undefined
      let live = true
      const read = async () => {
        const status = await api.google()
        const events = status.connected ? await api.events(month) : []
        if (live) setGoogle({ status, events, problem: '', month })
      }
      read().catch((e: unknown) => {
        const problem = googleProblem(e)
        if (live) setGoogle((g) => ({ ...g, problem }))
      })
      return () => {
        live = false
      }
    }, [api, month]),
  )
  return google
}
