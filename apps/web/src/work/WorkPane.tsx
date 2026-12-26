import type { VideoJob, WorkFile } from '@pitter/protocol'
import { useMemo, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { EngineMark } from '../agent/EngineMark.js'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { AgentIcon, FilmIcon } from '../theme/icons.js'
import { useNow, useWork } from './useWork.js'
import { workViews, type WorkBody, type WorkView } from './work-view.js'
import './work.css'

const FILTERS = ['all', 'working', 'attention'] as const
type Filter = (typeof FILTERS)[number]
type Props = {
  store: PitterStore
  /** 채널·DM에서 시킨 세션의 Bot. */
  owners: Map<string, string>
  onChat(at: { hostId: string; sessionId: string }, memberId?: string): void
  onVideo(jobId: string): void
  /** 제목 줄의 양 끝에 두는 단추. */
  start?: ReactNode
  end?: ReactNode
}

/** 작업 현장: 지금 일하는 에이전트를 카드로 모아 본다. 채널과 같은 층의 화면이라 보는 동안만 그린다. */
export function WorkPane({ store, owners, onChat, onVideo, start, end }: Props) {
  const { t } = useI18n()
  const [filter, setFilter] = useState<Filter>('all')
  const disconnected = usePitter(store, (s) => s.disconnected)
  const agents = usePitter(store, (s) => s.agents)
  const members = usePitter(store, (s) => s.members)
  const trees = usePitter(store, (s) => s.trees)
  const browserSpaces = usePitter(store, (s) => s.browserSpaces)
  const videoJobs = usePitter(store, (s) => s.videoJobs)
  const cards = useWork(store.client, !disconnected)
  const now = useNow(15_000)
  const views = useMemo(
    () => cards && workViews({ agents, members, trees, browserSpaces, videoJobs, disconnected, owners }, cards, now),
    [cards, agents, members, trees, browserSpaces, videoJobs, disconnected, owners, now],
  )
  const pick = (f: Filter) => (f === 'all' ? views : views?.filter((v) => v.state === f)) ?? []
  const open = ({ target: to, member }: WorkView) => {
    if (to.kind === 'video') onVideo(to.jobId)
    else if (to.kind === 'space') store.openSpace(to.spaceId)
    else onChat(to, member?.id)
  }
  return (
    <section className="work-floor" aria-label={t('work.title')}>
      <header className="ch-head">
        {start}
        <h2 className="ch-title">{t('work.title')}</h2>
        {!!views?.length &&
          FILTERS.map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {t(`work.filter.${f}`, { count: pick(f).length })}
            </button>
          ))}
        {end}
      </header>
      {!views ? (
        <Empty text={t(disconnected ? 'work.offline' : 'work.loading')} />
      ) : !views.length ? (
        <Empty text={t('work.empty')} hint={t('work.emptyHint')} />
      ) : (
        <div className="work-pane">
          {disconnected && <p className="work-note">{t('work.offline')}</p>}
          {pick(filter).length === 0 && <p className="work-note">{t('work.none')}</p>}
          <ul className="work-grid">
            {pick(filter).map((v) => (
              <Card key={v.key} view={v} now={now} onOpen={() => open(v)} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

const Empty = ({ text, hint }: { text: string; hint?: string }) => (
  <div className="work-pane work-empty">
    <p>{text}</p>
    {hint && <p className="work-note">{hint}</p>}
  </div>
)

function openLabel(t: Translate, v: WorkView): string {
  if (v.body.kind === 'ask' || v.body.kind === 'browser-ask') return t('work.open.ask')
  return t(`work.open.${v.target.kind}`)
}

function Card(p: { view: WorkView; now: number; onOpen(): void }) {
  const { t } = useI18n()
  const { view: v } = p
  const name = v.name ?? t('video.title')
  const label = openLabel(t, v)
  return (
    <li className="work-card" data-state={v.state} aria-label={name}>
      <div className="work-who">
        <Mark view={v} />
        <div>
          <strong title={name}>{name}</strong>
          {v.task && <span title={v.task}>{v.task}</span>}
        </div>
        <Status view={v} now={p.now} />
      </div>
      <div className="work-body">
        <Body body={v.body} />
      </div>
      <div className="work-foot">
        <span title={v.now}>{v.failed ? t('work.failed') : v.now}</span>
        <button data-main={v.state === 'attention' || undefined} aria-label={`${name}: ${label}`} onClick={p.onOpen}>
          {label}
        </button>
      </div>
    </li>
  )
}

function Mark({ view: v }: { view: WorkView }) {
  if (v.member) return <Avatar m={v.member} size={28} font={12} />
  return (
    <span className="work-mark" aria-hidden="true">
      {v.agent ? (
        <EngineMark agent={v.agent} size={16} />
      ) : v.key.startsWith('video:') ? (
        <FilmIcon size={16} />
      ) : (
        <AgentIcon size={16} />
      )}
    </span>
  )
}

function Status({ view: v, now }: { view: WorkView; now: number }) {
  const { t } = useI18n()
  if (v.state === 'done') {
    const minutes = Math.max(0, Math.floor((now - (v.endedAt ?? now)) / 60_000))
    return <span className="work-state">✓ {minutes ? t('work.doneAgo', { minutes }) : t('work.doneNow')}</span>
  }
  return (
    <span className="work-state">
      {t(`work.state.${v.state}`)}
      {v.state === 'working' && v.startedAt !== undefined && <Elapsed since={v.startedAt} />}
    </span>
  )
}

/** 1초마다 바뀌는 글은 여기서만 다시 그린다. */
function Elapsed({ since }: { since: number }) {
  const s = Math.max(0, Math.floor((useNow(1000) - since) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  return <span className="work-time"> {h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`}</span>
}

function Body({ body }: { body: WorkBody }) {
  const { t } = useI18n()
  switch (body.kind) {
    case 'ask':
      return (
        <div className="work-say">
          <span>{t('work.ask')}</span>
          {body.text && <code>{body.text}</code>}
        </div>
      )
    case 'browser-ask':
      return (
        <div className="work-say">
          <span>{t('work.browserAsk')}</span>
          <strong>{body.space}</strong>
        </div>
      )
    case 'video':
      return <Video job={body.job} />
    case 'browser':
      return (
        <div className="work-say">
          <small>{t('work.browser')}</small>
          <strong>{body.last?.site ?? t('work.noSite')}</strong>
          {body.last && <span>{action(t, body.last.do)}</span>}
        </div>
      )
    case 'files':
      return <Files files={body.files} more={body.more} />
    case 'text':
      return <p className="work-text">{body.text ?? t('work.starting')}</p>
  }
}

function action(t: Translate, name: string): string {
  if (name === 'goto' || name === 'back' || name === 'reload') return t('work.do.goto')
  if (name === 'click' || name === 'drag' || name === 'select') return t('work.do.click')
  if (name === 'fill' || name === 'press') return t('work.do.fill')
  if (name === 'scroll') return t('work.do.scroll')
  return t('work.do.other')
}

function Files({ files, more }: { files: WorkFile[]; more: number }) {
  const { t } = useI18n()
  return (
    <ul className="work-files">
      {files.map((f) => (
        <li key={f.path}>
          <span title={f.path} data-deleted={f.deleted}>
            {f.path}
          </span>
          {f.deleted && <small>{t('agent.deleted')}</small>}
          <span className="work-add">+{f.added}</span>
          <span className="work-del">−{f.removed}</span>
        </li>
      ))}
      {more > 0 && <li className="work-more">{t('work.moreFiles', { count: more })}</li>}
    </ul>
  )
}

function Video({ job }: { job: VideoJob }) {
  const { t } = useI18n()
  const p = job.status === 'running' && job.progress && job.progress.total > 0 ? job.progress : undefined
  const percent = p ? Math.min(100, Math.floor((p.frame / p.total) * 100)) : 0
  const kind = job.kind === 'split' ? 'split' : job.final ? 'final' : 'review'
  return (
    <div className="work-say">
      <small>{t(`video.kind.${kind}`)}</small>
      <strong className="work-percent">{p ? `${percent}%` : t(`video.status.${job.status}`)}</strong>
      {p && (
        <>
          <span
            className="work-bar"
            role="progressbar"
            aria-label={t('video.progress')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ width: `${percent}%` }} />
          </span>
          <small>{t('work.frames', { frame: p.frame, total: p.total })}</small>
        </>
      )}
    </div>
  )
}
