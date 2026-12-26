import { isVideoJobOver, type VideoCheck, type VideoJob, type VideoStatus } from '@pitter/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import { type PitterStore, usePitter } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { CloseIcon, PlusIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import './video.css'

type Props = {
  store: PitterStore
  /** 처음 고를 작업. */
  first?: string
  close(): void
}

/** 상태를 모양과 글자로 함께 보인다(색만으로 구분하지 않는다). */
const MARK: Record<VideoJob['status'], string> = { queued: '○', running: '◐', done: '✓', failed: '✕', canceled: '–' }

const folder = (path: string) => path.split('/').filter(Boolean).at(-2) ?? path
const percent = (j: VideoJob) =>
  j.progress && j.progress.total > 0 ? Math.min(100, Math.floor((j.progress.frame / j.progress.total) * 100)) : 0
const size = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

function kindOf(t: Translate, j: VideoJob): string {
  if (j.kind === 'split') return t('video.kind.split')
  return j.final ? t('video.kind.final') : t('video.kind.review')
}

/** 엔진이나 준비물이 없을 때 시작 단추 옆에 적는 이유. */
function missing(t: Translate, s: VideoStatus | null): string | undefined {
  if (!s) return t('video.loading')
  if (!s.engine) return t('video.noEngine')
  if (!s.ffmpeg) return t('video.noFfmpeg')
  return undefined
}

/** 영상 대화상자. 왼쪽은 작업 목록, 오른쪽은 고른 작업이나 새 렌더다. */
export function Videos({ store, first, close }: Props) {
  const { t } = useI18n()
  const jobs = usePitter(store, (s) => s.videoJobs)
  const status = usePitter(store, (s) => s.videoStatus)
  // 만든 시각 순서. 상태가 바뀌어도 자리를 옮기지 않는다.
  const list = [...jobs].sort((a, b) => b.createdAt - a.createdAt)
  const [picked, setPicked] = useState<string | 'new' | undefined>(first)
  const at = picked ?? list[0]?.id ?? 'new'
  const job = at === 'new' ? undefined : list.find((j) => j.id === at)
  useEscape(close)
  return (
    <div role="presentation" className="video-veil" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label={t('video.title')} className="video-dialog">
        <div className="video-head">
          <span style={{ fontSize: 16, fontWeight: 600 }}>{t('video.title')}</span>
          <button aria-label={t('add.close')} className="video-close" onClick={close}>
            <CloseIcon size={14} stroke={2.4} />
          </button>
        </div>
        <div className="video-body">
          <nav className="video-list" aria-label={t('video.jobs')}>
            <button
              className="video-new"
              aria-current={at === 'new' || !job ? 'true' : undefined}
              onClick={() => setPicked('new')}
            >
              <PlusIcon size={14} stroke={2.2} />
              {t('video.new')}
            </button>
            {list.length === 0 && <p className="video-empty">{t('video.empty')}</p>}
            {list.map((j) => (
              <button
                key={j.id}
                className="video-row"
                data-job={j.id}
                data-status={j.status}
                aria-current={job?.id === j.id ? 'true' : undefined}
                onClick={() => setPicked(j.id)}
              >
                <span className="video-row-title">{folder(j.out ?? j.episode)}</span>
                <span className="video-row-meta">
                  <span aria-hidden="true">{MARK[j.status]}</span> {t(`video.status.${j.status}`)}
                  {j.status === 'running' && j.progress ? ` ${percent(j)}%` : ''} · {kindOf(t, j)}
                </span>
                {j.status === 'running' && <Bar job={j} label={t('video.progress')} />}
              </button>
            ))}
          </nav>
          <section className="video-main">
            {job ? (
              <Detail key={job.id} store={store} job={job} />
            ) : (
              <NewRender store={store} status={status} onStarted={(id) => setPicked(id)} />
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

function Bar({ job, label }: { job: VideoJob; label: string }) {
  const known = !!job.progress && job.progress.total > 0
  return (
    <span
      className="video-bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(known ? { 'aria-valuenow': percent(job) } : {})}
    >
      <span style={{ width: `${known ? percent(job) : 0}%` }} />
    </span>
  )
}

function NewRender(p: { store: PitterStore; status: VideoStatus | null; onStarted(id: string): void }) {
  const { t } = useI18n()
  const id = useId()
  const [episode, setEpisode] = useState('')
  const [final, setFinal] = useState(false)
  const [busy, setBusy] = useState<'check' | 'start' | undefined>()
  /** 검사한 경로와 결과. 경로를 고치면 다시 검사해야 한다. */
  const [checked, setChecked] = useState<{ episode: string; result: VideoCheck } | undefined>()
  const [error, setError] = useState<string | undefined>()
  const path = episode.trim()
  const why = missing(t, p.status)
  const result = checked?.episode === path ? checked.result : undefined
  const run = async (what: 'check' | 'start', fn: () => Promise<void>) => {
    setBusy(what)
    setError(undefined)
    try {
      await fn()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(undefined)
    }
  }
  const check = () =>
    run('check', async () => {
      const r = await p.store.client.video.check({ episode: path, deep: true })
      setChecked({ episode: path, result: r })
    })
  const start = () =>
    run('start', async () => {
      const job = await p.store.startVideo({ kind: 'render', episode: path, ...(final ? { final: true } : {}) })
      p.onStarted(job.id)
    })
  return (
    <form
      className="video-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!path || busy || why) return
        void (result?.ok ? start() : check())
      }}
    >
      <h2 className="video-h">{t('video.new')}</h2>
      <p className="video-note">{t('video.newHint')}</p>
      <label htmlFor={`${id}-ep`} className="video-label">
        {t('video.episode')}
      </label>
      <input
        id={`${id}-ep`}
        className="video-input"
        value={episode}
        placeholder="/path/to/episode.json"
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setEpisode(e.target.value)}
      />
      <label className="video-check">
        <input type="checkbox" checked={final} onChange={(e) => setFinal(e.target.checked)} />
        <span>
          {t('video.final')}
          <small>{t('video.finalHint')}</small>
        </span>
      </label>
      {result && <CheckResult result={result} />}
      {error && (
        <p role="alert" className="video-error">
          {error}
        </p>
      )}
      <div className="video-actions">
        {why && <span className="video-why">{why}</span>}
        <button type="button" className="video-ghost" disabled={!path || !!busy || !!why} onClick={() => void check()}>
          {busy === 'check' ? t('video.checking') : t('video.check')}
        </button>
        <button type="submit" className="video-primary" disabled={!path || !!busy || !!why || !result?.ok}>
          {busy === 'start' ? t('video.starting') : t('video.start')}
        </button>
      </div>
      {!why && !result && path && <p className="video-note">{t('video.checkFirst')}</p>}
    </form>
  )
}

function CheckResult({ result }: { result: VideoCheck }) {
  const { t } = useI18n()
  const where = (i: VideoCheck['errors'][number]) =>
    [i.scene === undefined ? '' : t('video.scene', { n: i.scene + 1 }), i.line ?? ''].filter(Boolean).join(' · ')
  return (
    <div className="video-result" data-ok={result.ok} role="status">
      <strong>
        <span aria-hidden="true">{result.ok ? '✓' : '✕'}</span>{' '}
        {result.ok ? t('video.checkOk') : t('video.checkBad', { count: result.errors.length })}
      </strong>
      <span className="video-note">
        {t('video.checkCounts', { lines: result.lines ?? 0, scenes: result.scenes ?? 0 })}
        {result.totalSecs === undefined ? '' : ` · ${t('video.seconds', { n: result.totalSecs.toFixed(1) })}`}
      </span>
      {result.audio === 'none' && <span className="video-note">{t('video.noAudio')}</span>}
      {result.errors.length > 0 && (
        <ul aria-label={t('video.errors')}>
          {result.errors.map((i, n) => (
            <li key={n}>
              {where(i) && <b>{where(i)}: </b>}
              {i.message}
            </li>
          ))}
        </ul>
      )}
      {result.warnings.length > 0 && (
        <ul aria-label={t('video.warnings')} className="video-warnings">
          {result.warnings.map((i, n) => (
            <li key={n}>
              {where(i) && <b>{where(i)}: </b>}
              {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Detail({ store, job }: { store: PitterStore; job: VideoJob }) {
  const { t } = useI18n()
  const [src, setSrc] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const retried = useRef(false)
  const movie = job.status === 'done' ? job.outputs?.find((o) => o.name.endsWith('.mp4'))?.name : undefined
  const load = (name: string) =>
    store.client.video.link(job.id, name).then(
      (l) => setSrc(l.url),
      (e: unknown) => setError(message(e)),
    )
  useEffect(() => {
    if (movie) void load(movie)
    // 작업이 끝나 영상이 생기면 한 번 읽는다.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [movie])
  const save = async (name: string) => {
    setError(undefined)
    try {
      const l = await store.client.video.link(job.id, name)
      const a = document.createElement('a')
      a.href = l.url
      a.download = name
      a.click()
    } catch (e) {
      setError(message(e))
    }
  }
  const cancel = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await store.cancelVideo(job.id)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="video-detail">
      <h2 className="video-h">{folder(job.out ?? job.episode)}</h2>
      <p className="video-state" data-status={job.status}>
        <span aria-hidden="true">{MARK[job.status]}</span> {t(`video.status.${job.status}`)}
        {job.status === 'running' && job.progress ? ` ${percent(job)}%` : ''} · {kindOf(t, job)}
      </p>
      {job.status === 'running' && <Bar job={job} label={t('video.progress')} />}
      {job.status === 'queued' && <p className="video-note">{t('video.queuedHint')}</p>}
      {src && movie && (
        <video
          className="video-player"
          controls
          preload="metadata"
          src={src}
          aria-label={movie}
          // 주소가 만료되면 한 번 새로 받는다.
          onError={() => {
            if (retried.current) return
            retried.current = true
            void load(movie)
          }}
        />
      )}
      {job.warning && <p className="video-warning">{job.warning}</p>}
      {job.error && (
        <pre className="video-log" aria-label={t('video.engineSaid')}>
          {job.error.message.trim() || t('video.exit', { code: job.error.code ?? '-' })}
        </pre>
      )}
      <dl className="video-facts">
        <dt>{t('video.episode')}</dt>
        <dd>{job.episode}</dd>
        {job.out && (
          <>
            <dt>{t('video.output')}</dt>
            <dd>{job.out}</dd>
          </>
        )}
      </dl>
      {job.outputs && job.outputs.length > 0 && (
        <ul className="video-files" aria-label={t('video.files')}>
          {job.outputs.map((o) => (
            <li key={o.name}>
              <span>{o.name}</span>
              <span className="video-note">{size(o.bytes)}</span>
              <button
                className="video-ghost"
                aria-label={`${t('video.download')} ${o.name}`}
                onClick={() => void save(o.name)}
              >
                {t('video.download')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="video-error">
          {error}
        </p>
      )}
      {!isVideoJobOver(job.status) && (
        <div className="video-actions">
          <button className="video-ghost" disabled={busy} onClick={() => void cancel()}>
            {t('video.cancel')}
          </button>
        </div>
      )}
    </div>
  )
}
