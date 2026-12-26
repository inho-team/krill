import { useEffect, useState } from 'react'
import {
  shiftDate,
  type CalendarClient,
  type CalendarEvent,
  type CalendarStatus,
  type ScheduleItem,
} from '@pitter/protocol'
import { ApiFailure } from '../api/client.js'
import { useI18n, type Translate } from '../i18n/index.js'

export function googleError(e: unknown, t: Translate) {
  if (e instanceof ApiFailure && e.error.code === 'conflict') return t('cal.googleConflict')
  if (e instanceof ApiFailure && e.error.code === 'forbidden') return t('cal.googleReconnect')
  return t('cal.googleError')
}

export function useGoogle(api: CalendarClient, month: string, editing: boolean) {
  const { t } = useI18n()
  const [status, setStatus] = useState<CalendarStatus>()
  const [entries, setEntries] = useState<CalendarEvent[]>([])
  const [issue, setIssue] = useState('')
  const [open, setOpen] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision((n) => n + 1)
  const [linkIssue, setLinkIssue] = useState('')
  useEffect(() => {
    if (editing || waiting) return
    let seq = 0
    const reload = async () => {
      const id = ++seq
      try {
        const info = await api.status()
        if (seq !== id) return
        setStatus(info)
        const list = info.connected ? await api.list(month) : []
        if (seq === id) {
          setEntries(list)
          setIssue('')
        }
      } catch (e) {
        if (seq === id) {
          setEntries([])
          setIssue(googleError(e, t))
        }
      }
    }
    void reload()
    const focus = () => {
      if (!document.hidden) void reload()
    }
    const interval = setInterval(focus, 60000)
    window.addEventListener('focus', focus)
    return () => {
      seq++
      clearInterval(interval)
      window.removeEventListener('focus', focus)
    }
  }, [api, month, editing, waiting, revision, t])
  const change = async () => {
    if (waiting || !status?.manage) return
    if (status.connected && !window.confirm(t('cal.disconnectConfirm'))) return
    setLinkIssue('')
    setWaiting(true)
    try {
      const info = await (status.connected ? api.disconnect() : api.connect())
      setStatus(info)
      setEntries([])
      setIssue('')
    } catch {
      setLinkIssue(t('cal.googleError'))
    } finally {
      setWaiting(false)
    }
  }
  const items: ScheduleItem[] = []
  const min = shiftDate(month + '-01', -7),
    max = shiftDate(month + '-01', 42)
  const byId = new Map<string, CalendarEvent>()
  for (const entry of entries) {
    const id = 'google:' + entry.id
    byId.set(id, entry)
    for (
      let date = entry.date < min ? min : entry.date;
      date <= entry.lastDate && date <= max;
      date = shiftDate(date, 1)
    ) {
      items.push({
        id,
        date,
        title: entry.title || t('cal.untitled'),
        note: entry.note,
        time: date === entry.date ? entry.time : '',
        end: date === entry.lastDate ? entry.end : '',
        list: t('cal.google'),
        ticketId: '',
        repeat: 'once',
        done: [],
        alert: false,
      })
    }
  }
  const button = status?.available && (
    <button aria-expanded={open} onClick={() => setOpen(!open)} className="ui-btn small">
      <i className={status.connected ? 'google' : ''} />
      {t('cal.google')}
    </button>
  )
  const panel = (
    <>
      {open && status?.available && (
        <div className="sc-connection">
          <span>
            {waiting
              ? t('cal.googleBusy')
              : status.connected
                ? t('cal.googleReady')
                : status.manage
                  ? t('cal.googleHelp')
                  : t('cal.googleRemote')}{' '}
            {status.temporary && status.manage && t('cal.temporary')}
          </span>
          {status.connected && <button onClick={refresh}>{t('cal.sync')}</button>}
          {status.manage && (
            <button disabled={waiting} onClick={() => void change()}>
              {t(status.connected ? 'cal.disconnect' : 'cal.connect')}
            </button>
          )}
        </div>
      )}
      {linkIssue && <p role="alert">{linkIssue}</p>}
      {issue && (
        <p role="alert">
          {issue} <button onClick={refresh}>{t('cal.retry')}</button>
        </p>
      )}
    </>
  )
  return { items, byId, button, panel, connected: status?.connected, refresh, waiting }
}
