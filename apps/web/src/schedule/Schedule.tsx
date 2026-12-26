import { displayWorkflow } from '../workflow/template-labels.js'
import {
  calendarTrigger,
  occurs,
  quickEvent,
  ticketKey,
  type ScheduleItem,
  type CalendarEvent,
  type ScheduleSnapshot,
  type ScheduleChange,
} from '@pitter/protocol'
import { useEffect, useState, useRef } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { ApiFailure } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import './schedule.css'

import { useGoogle, googleError } from './Google.js'
import { Planner, type View } from './Planner.js'
import { Automation } from './Automation.js'
const todayIn = (timeZone?: string) => new Date().toLocaleDateString('sv-SE', { timeZone })
const blank = (date: string): ScheduleItem => ({
  date,
  title: '',
  time: '',
  end: '',
  note: '',
  alert: false,
  repeat: 'once',
  ticketId: '',
  done: [],
})
type Props = {
  store: PitterStore
  /** 주면 덮는 창으로 띄운다(폰 화면). 없으면 탭의 내용으로 그린다. */
  close?(): void
  /** 보고 있는 탭인지. */
  active?: boolean
  openTicket(id: string): void
  onAutomations?: (() => void) | undefined
}
export function Schedule({ store, close, active = true, openTicket, onAutomations }: Props) {
  const { lang, t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const tickets = usePitter(store, (s) => s.tickets)
  const teams = usePitter(store, (s) => s.teams)
  const members = usePitter(store, (s) => s.members)
  const workflows = usePitter(store, (s) => s.workflows).map((w) => displayWorkflow(lang, w, members))
  const runs = usePitter(store, (s) => s.runs)
  const [data, setData] = useState<ScheduleSnapshot>()
  const [day, setDay] = useState(todayIn())
  const [filter, setFilter] = useState<'all' | 'personal' | 'tickets' | 'agent'>('all')
  const [draft, setDraft] = useState<ScheduleItem>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState<View>('month')
  const [quick, setQuick] = useState('')
  const [group, setGroup] = useState('')
  const [search, setSearch] = useState('')
  /** 다른 탭에서 돌아오면 바로 다시 읽는다. */
  const shown = useRef(active)
  const dragged = useRef<ScheduleItem | null>(null)
  const api = store.client.schedule
  const [external, setExternal] = useState<CalendarEvent | 'new'>()
  const google = useGoogle(store.client.calendar, day.slice(0, 7), !!draft || busy || !active)
  const existing = external && external !== 'new' ? external : undefined
  const allItems = [...(data?.items ?? []), ...google.items]
  useEffect(() => {
    const el = dialog.current
    if (!el) return
    if (el.showModal) el.showModal()
    else el.open = true
    return () => el.close?.()
  }, [])
  useEffect(() => {
    let live = true
    api
      .list()
      .then((s) => {
        if (live) {
          setData(s)
          setDay(todayIn(s.zone))
        }
      })
      .catch(() => {
        if (live) setError(t('cal.error'))
      })
    return () => {
      live = false
    }
  }, [api, retry, t])
  const today = todayIn(data?.zone)
  const date = new Date(day)
  useEffect(() => {
    const back = active && !shown.current
    shown.current = active
    if (draft || busy || !data || !active) return
    let live = true
    const reload = () => {
      if (document.hidden) return
      void api
        .list()
        .then((next) => {
          if (live) setData((old) => (old && next.revision > old.revision ? next : old))
        })
        .catch(() => {})
    }
    if (back) reload()
    const interval = setInterval(reload, 30000)
    window.addEventListener('focus', reload)
    return () => {
      live = false
      clearInterval(interval)
      window.removeEventListener('focus', reload)
    }
  }, [api, draft, busy, data, active])
  const groups = (x: ScheduleItem) => [...(x.list ? [x.list] : []), ...(x.tags ?? []).map((tag) => '#' + tag)]
  const options = [...new Set(allItems.flatMap(groups))].sort()
  const term = search.trim().toLocaleLowerCase()
  const format = (d: Date, opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString(lang, { ...opts, timeZone: 'UTC' })
  const visible = allItems
    .filter(
      (x) =>
        filter === 'all' ||
        (filter === 'agent'
          ? !!(x.workflowId || x.memberId)
          : filter === 'tickets'
            ? !!x.ticketId
            : !x.ticketId && !x.workflowId && !x.memberId),
    )
    .filter(
      (x) =>
        (!group || groups(x).includes(group)) &&
        [x.title, x.note, ...groups(x)].join(' ').toLocaleLowerCase().includes(term),
    )
    .sort((a, b) => a.time.localeCompare(b.time))
  const events = visible.filter((x) => occurs(x, day))
  const late =
    day === today
      ? visible.filter(
          (x) => !google.byId.has(x.id!) && x.repeat === 'once' && x.date < day && !x.done.includes(x.date),
        )
      : []
  const jobs =
    !group && (filter === 'all' || filter === 'agent')
      ? workflows
          .flatMap((w) =>
            w.on && w.name.toLocaleLowerCase().includes(term)
              ? w.nodes.flatMap((n) =>
                  n.kind === 'trigger.schedule' && typeof n.config.daily === 'string'
                    ? [{ w, time: n.config.daily, id: w.id + ':' + n.id }]
                    : [],
                )
              : [],
          )
          .sort((a, b) => a.time.localeCompare(b.time))
      : []
  const save = async (change: ScheduleChange, moved?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = await api.save(change)
      setData(next)
      if (moved) setDay(moved)
      if (!next.items.some((x) => groups(x).includes(group))) setGroup('')
      if (draft && 'item' in change) {
        if (!draft.id || !occurs(draft, day)) setDay(draft.date)
        setFilter('all')
        setSearch('')
        setQuick('')
        setGroup('')
      }
      setDraft(undefined)
    } catch (e) {
      if (e instanceof ApiFailure && e.error.code === 'conflict') {
        setError(t('cal.conflict'))
        setDraft(undefined)
        setData(undefined)
        setRetry((n) => n + 1)
      } else setError(e instanceof Error ? e.message : t('cal.error'))
    } finally {
      setBusy(false)
    }
  }
  const saveGoogle = async (remove = false) => {
    if (!draft || !external || busy || existing?.locked) return
    const { title, date, time, end, note, repeat } = draft
    if (!remove && time && (!end || end <= time)) {
      setError(t('cal.googleEnd'))
      return
    }
    const event = { title, date, time, end, note, repeat }
    setBusy(true)
    setError('')
    try {
      if (existing) {
        const { id, version } = existing
        await store.client.calendar.write(
          remove ? { type: 'delete', id, version } : { type: 'update', id, version, event },
        )
      } else await store.client.calendar.write({ type: 'create', event })
      setDraft(undefined)
      setExternal(undefined)
      setDay(date)
      setQuick('')
      setGroup('')
      setSearch('')
      setFilter('all')
      google.refresh()
    } catch (e) {
      setError(googleError(e, t))
    } finally {
      setBusy(false)
    }
  }
  const patch = (fields: Partial<ScheduleItem>) => setDraft((x) => x && { ...x, ...fields })
  const cancel = () => {
    if (!busy) {
      if (draft) {
        setExternal(undefined)
        setDraft(undefined)
        setError('')
      } else close?.()
    }
  }
  const preview = () => {
    const parsed = quickEvent(quick, today, day)
    if (!parsed) {
      setError(t('cal.parseError'))
      return
    }
    setError('')
    setDraft({ ...blank(day), ...parsed })
  }
  const move = (to: string) => {
    const from = dragged.current
    dragged.current = null
    if (!from || !data || from.repeat !== 'once' || from.date === to || !data.items.includes(from)) return
    void save({ revision: data.revision, item: { ...from, date: to, done: from.done.length ? [to] : [] } }, to)
  }
  const row = (x: ScheduleItem, on: string) => {
    const fromGoogle = google.byId.get(x.id!)
    if (fromGoogle)
      return (
        <div key={x.id} className="sc-row">
          <i className="google" />
          <button
            aria-label={x.title}
            onClick={() => {
              setError('')
              setExternal(fromGoogle)
              setDraft({
                ...x,
                title: fromGoogle.title,
                date: fromGoogle.date,
                time: fromGoogle.time,
                end: fromGoogle.end,
              })
            }}
          >
            <small>
              {x.time || t('cal.day')}
              {x.end ? ' – ' + x.end : ''} · Google
            </small>
            <span>{x.title}</span>
          </button>
        </div>
      )
    const member = members.find((m) => m.id === x.memberId) ?? teams.find((t) => 'team:' + t.id === x.memberId)
    const wf = workflows.find((w) => w.id === x.workflowId)
    const run =
      (x.workflowId || x.memberId) &&
      runs.find(
        (r) =>
          r.trigger === 'Calendar ' + x.id &&
          new Date(r.startedAt).toLocaleDateString('sv-SE', { timeZone: data!.zone }) === on,
      )
    const checked = x.done.includes(on)
    const ticket = tickets.find((k) => k.id === x.ticketId)
    return (
      <div className="sc-row" key={x.id}>
        <input
          type="checkbox"
          aria-label={x.title}
          checked={checked}
          disabled={busy}
          onChange={() =>
            void save({
              revision: data!.revision,
              item: { ...x, done: checked ? x.done.filter((d) => d !== on) : [...x.done, on] },
            })
          }
        />
        <button
          draggable={!busy && x.repeat === 'once'}
          onDragStart={(e) => {
            dragged.current = x
            e.dataTransfer?.setData('text/plain', x.id!)
          }}
          onDragEnd={() => {
            dragged.current = null
          }}
          aria-label={x.title}
          onClick={() => {
            setError('')
            setDraft(x)
          }}
        >
          <small>
            {on !== day ? on + ' · ' : ''}
            {x.time || t('cal.day')}
            {x.end ? ' – ' + x.end : ''}
            {x.repeat !== 'once' ? ' · ' + t(`cal.${x.repeat}`) : ''}
          </small>
          <span style={{ textDecoration: checked ? 'line-through' : 'none' }}>{x.title}</span>
          {!!groups(x).length && <small>{groups(x).join(' · ')}</small>}
          {(x.workflowId || x.memberId) && (
            <small>
              <i className="agent" /> {member?.name ?? (wf?.on ? wf.name : t('cal.inactive'))} ·{' '}
              {run
                ? t(run.status === 'canceled' ? 'wf.run.canceled' : `wf.step.${run.status}`)
                : checked
                  ? t('cal.skipped')
                  : x.time}
            </small>
          )}
        </button>
        {ticket ? (
          <button
            title={ticket.title}
            onClick={() => {
              close?.()
              openTicket(ticket.id)
            }}
          >
            {ticketKey(ticket)}
          </button>
        ) : x.ticketId ? (
          <small>{t('cal.missing')}</small>
        ) : null}
      </div>
    )
  }
  const body = (
    <>
      <header>
        <strong>{draft ? (draft.id ? t('cal.title') : t('cal.new')) : t('cal.title')}</strong>
        {!draft && google.button}
        {!draft && onAutomations && (
          <button className="sc-google" data-screen="automations" onClick={onAutomations}>
            {t('settings.openAutomations')}
          </button>
        )}
        <small>{data?.zone}</small>
        {(close || draft) && (
          <button aria-label={t('mobile.close')} onClick={cancel}>
            <CloseIcon />
          </button>
        )}
      </header>
      {error && (
        <p role="alert">
          {error}{' '}
          {!data && (
            <button
              onClick={() => {
                setError('')
                setRetry((n) => n + 1)
              }}
            >
              {t('cal.retry')}
            </button>
          )}
        </p>
      )}
      {data &&
        (draft ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (external) {
                void saveGoogle()
                return
              }
              if (draft.end && draft.end <= draft.time) {
                setError(t('cal.invalid'))
                return
              }
              if ((draft.workflowId || draft.memberId) && !draft.time) {
                setError(t('cal.noTime'))
                return
              }
              if (
                draft.workflowId &&
                !workflows.some((w) => w.id === draft.workflowId && calendarTrigger(w, draft.ticketId, draft.time))
              ) {
                setError(t('cal.unavailable'))
                return
              }
              if (draft.tags && (draft.tags.length > 12 || draft.tags.some((tag) => tag.length > 32))) {
                setError(t('cal.tagError'))
                return
              }
              void save({ revision: data.revision, item: draft })
            }}
          >
            {!draft.id && google.connected && (
              <label>
                {t('cal.destination')}
                <select
                  value={external ? 'google' : 'krill'}
                  onChange={(e) => setExternal(e.target.value === 'google' ? 'new' : undefined)}
                >
                  <option value="krill">Pitter</option>
                  <option value="google">{t('cal.primary')}</option>
                </select>
              </label>
            )}
            {existing && <strong>{t('cal.primary')}</strong>}
            {existing?.recurring && <small>{t('cal.googleInstance')}</small>}
            {existing?.locked && (
              <small>
                {t('cal.googleRead')} · {existing.date} – {existing.lastDate}
              </small>
            )}
            <fieldset disabled={busy || existing?.locked}>
              <label>
                {t('ticket.title')}
                <input
                  required
                  autoFocus
                  maxLength={200}
                  value={draft.title}
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </label>
              <label>
                {t('cal.date')}
                <input
                  required
                  type="date"
                  min="1000-01-01"
                  max="9999-12-31"
                  value={draft.date}
                  onChange={(e) =>
                    patch({
                      date: e.target.value,
                      ...(draft.repeat === 'once' && draft.done.length ? { done: [e.target.value] } : {}),
                    })
                  }
                />
              </label>
              <div className="sc-times">
                <label>
                  {t('cal.start')}
                  <input
                    type="time"
                    value={draft.time}
                    onChange={(e) =>
                      patch(e.target.value ? { time: e.target.value } : { time: '', end: '', alert: false })
                    }
                  />
                </label>
                <label>
                  {t('cal.end')}
                  <input
                    disabled={!draft.time}
                    type="time"
                    value={draft.end}
                    onChange={(e) => patch({ end: e.target.value })}
                  />
                </label>
              </div>
              {!external && (
                <label>
                  <input
                    type="checkbox"
                    disabled={!draft.time}
                    checked={draft.alert}
                    onChange={(e) => patch({ alert: e.target.checked })}
                  />{' '}
                  {t('cal.alarm')}
                </label>
              )}
              {!existing && (
                <label>
                  {t('cal.repeat')}
                  <select
                    value={draft.repeat}
                    onChange={(e) => patch({ repeat: e.target.value as ScheduleItem['repeat'] })}
                  >
                    {(['once', 'daily', 'weekly', 'monthly'] as const).map((r) => (
                      <option key={r} value={r}>
                        {t(`cal.${r}`)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!external && (
                <>
                  {draft.id && draft.repeat !== 'once' && <small>{t('cal.series')}</small>}
                  <label>
                    {t('cal.link')}
                    <select value={draft.ticketId} onChange={(e) => patch({ ticketId: e.target.value })}>
                      <option value="">{t('cal.personal')}</option>
                      {draft.ticketId && !tickets.some((k) => k.id === draft.ticketId) && (
                        <option value={draft.ticketId}>{t('cal.missing')}</option>
                      )}
                      {tickets.map((k) => (
                        <option key={k.id} value={k.id}>
                          {ticketKey(k)} · {k.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Automation
                    teams={teams}
                    members={members}
                    draft={draft}
                    workflows={workflows}
                    runs={runs}
                    zone={data.zone}
                    patch={patch}
                  />
                  <div className="sc-times">
                    <label>
                      {t('cal.list')}
                      <input
                        list="sc-lists"
                        maxLength={40}
                        value={draft.list ?? ''}
                        onChange={(e) => patch({ list: e.target.value })}
                      />
                    </label>
                    <datalist id="sc-lists">
                      {options
                        .filter((x) => !x.startsWith('#'))
                        .map((x) => (
                          <option key={x} value={x} />
                        ))}
                    </datalist>
                    <label>
                      {t('cal.tags')}
                      <input
                        defaultValue={draft.tags?.join(', ')}
                        placeholder={t('cal.tagHint')}
                        onChange={(e) =>
                          patch({
                            tags: [
                              ...new Set(
                                e.target.value
                                  .split(',')
                                  .map((v) => v.trim().replace(/^#/, ''))
                                  .filter(Boolean),
                              ),
                            ],
                          })
                        }
                      />
                    </label>
                  </div>
                </>
              )}
              <label>
                {t('cal.note')}
                <textarea maxLength={4000} value={draft.note} onChange={(e) => patch({ note: e.target.value })} />
              </label>
            </fieldset>
            <footer>
              {draft.id && !existing?.locked && (
                <button
                  type="button"
                  disabled={busy}
                  className="danger"
                  onClick={() => {
                    if (existing) {
                      if (window.confirm(t('cal.googleDelete'))) void saveGoogle(true)
                      return
                    }
                    if (draft.id && window.confirm(t('cal.confirm')))
                      void save({ revision: data.revision, remove: draft.id })
                  }}
                >
                  {t('cal.delete')}
                </button>
              )}
              <button type="button" onClick={cancel}>
                {t('add.cancel')}
              </button>
              {!existing?.locked && (
                <button className="primary" disabled={busy || !draft.title.trim()}>
                  {external
                    ? t('cal.googleSave')
                    : t(draft.workflowId || draft.memberId ? 'cal.automationSave' : 'member.save')}
                </button>
              )}
            </footer>
          </form>
        ) : (
          <>
            {google.panel}
            <div className="sc-tools">
              <nav>
                {(['month', 'week', 'dailyView'] as const).map((v) => (
                  <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
                    {t(`cal.${v}`)}
                  </button>
                ))}
              </nav>
              <input
                aria-label={t('cal.quick')}
                placeholder={t('cal.placeholder')}
                value={quick}
                maxLength={380}
                onChange={(e) => setQuick(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && quick.trim()) preview()
                }}
              />
              <button disabled={!quick.trim()} className="primary" onClick={preview}>
                {t('cal.preview')}
              </button>
            </div>
            <div className={'sc-body sc-' + view + '-view'}>
              <section>
                <Planner
                  day={day}
                  today={today}
                  view={view}
                  setDay={setDay}
                  visible={visible}
                  jobs={jobs}
                  move={move}
                />
                <nav>
                  {(['all', 'personal', 'tickets', 'agent'] as const).map((f) => (
                    <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                      {f !== 'all' && <i className={f} />}
                      {t(f === 'tickets' ? 'right.tickets' : `cal.${f}`)}
                    </button>
                  ))}
                </nav>
                <div className="sc-times">
                  <input
                    type="search"
                    aria-label={t('cal.search')}
                    placeholder={t('cal.search')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <select aria-label={t('cal.group')} value={group} onChange={(e) => setGroup(e.target.value)}>
                    <option value="">{t('cal.group')}</option>
                    {options.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </div>
                {events.some((x) => !google.byId.has(x.id!) && x.repeat === 'once') && (
                  <small className="sc-hint">{t('cal.move')}</small>
                )}
              </section>
              <section>
                <nav>
                  <strong>{format(date, { month: 'short', day: 'numeric', weekday: 'short' })}</strong>
                  <button
                    className="primary"
                    aria-label={t('cal.new')}
                    onClick={() => {
                      setError('')
                      setDraft(blank(day))
                    }}
                  >
                    + {t('cal.new')}
                  </button>
                  {google.connected && (
                    <button
                      aria-label={t('cal.googleNew')}
                      onClick={() => {
                        setError('')
                        setExternal('new')
                        setDraft(blank(day))
                      }}
                    >
                      + Google
                    </button>
                  )}
                </nav>
                {!events.length && !jobs.length && <p>{t('cal.empty')}</p>}
                {events.map((x) => row(x, day))}
                {jobs.length > 0 && <h4>{t('cal.agent')}</h4>}
                {jobs.map(({ w, time, id }) => {
                  const run = runs.find(
                    (r) =>
                      r.workflowId === w.id &&
                      r.trigger === `Daily ${time}` &&
                      new Date(r.startedAt).toLocaleDateString('sv-SE', { timeZone: data.zone }) === day,
                  )
                  return (
                    <div key={id} className="sc-row">
                      <i className="agent" />
                      <div>
                        <small>
                          {time} · {t('cal.daily')}{' '}
                          {run && t(run.status === 'canceled' ? 'wf.run.canceled' : `wf.step.${run.status}`)}
                        </small>
                        {w.name}
                      </div>
                    </div>
                  )
                })}
                {late.length > 0 && (
                  <>
                    <h4 className="danger">{t('cal.overdue')}</h4>
                    {late.map((x) => row(x, x.date))}
                  </>
                )}
              </section>
            </div>
          </>
        ))}
    </>
  )
  if (!close)
    return (
      <section className="sc sc-pane" aria-label={t('cal.title')}>
        {body}
      </section>
    )
  return (
    <dialog
      ref={dialog}
      className="sc"
      aria-label={t('cal.title')}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
    >
      {body}
    </dialog>
  )
}
