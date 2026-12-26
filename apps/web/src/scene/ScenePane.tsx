import type { Scene } from '@pitter/protocol'
import type { SceneFrameMessage, SceneSource, View } from '@pitter/scene'
import { useEffect, useRef, useState } from 'react'
import { usePitter, type PitterStore, type SceneTab } from '../api/store.js'
import { relativeTime } from '../git/CommitGraph.js'
import { useI18n } from '../i18n/index.js'
import { SceneFrame, type SceneSend } from './SceneFrame.js'
import './scene.css'

/** How long to wait for the first picture. */
const READY_MS = 15_000
/** How long before a hidden tab's frame is unloaded. */
const UNLOAD_MS = 5 * 60_000

/** The 3D tab. Shows the list when no scene is chosen. */
export function ScenePane({ store, tab, active }: { store: PitterStore; tab: SceneTab; active: boolean }) {
  const scene = usePitter(store, (s) => s.scenes.find((x) => x.name === tab.name))
  if (!scene) return <SceneList store={store} />
  return <SceneView store={store} scene={scene} active={active} />
}

type Frame = { id: number; n: number; kit: string; source: SceneSource; ready: boolean }
type Problem = { n: number; message: string }

function SceneView({ store, scene, active }: { store: PitterStore; scene: Scene; active: boolean }) {
  const { t, lang } = useI18n()
  const { name } = scene
  const latest = scene.versions.at(-1)!
  const [picked, setPicked] = useState<number>()
  const want = scene.versions.some((v) => v.n === picked) ? picked! : latest.n
  // The visible frame is in front, and the one that will replace it is prepared behind.
  const [frames, setFrames] = useState<Frame[]>([])
  const [problem, setProblem] = useState<Problem>()
  const [attempt, setAttempt] = useState(0)
  const [fps, setFps] = useState<number>()
  const pane = useRef<HTMLDivElement>(null)
  const ids = useRef(0)
  const sends = useRef(new Map<number, SceneSend>())
  /** The last viewed position. Not used when it changes to a different neighborhood. */
  const seat = useRef<{ place: string | undefined; view: View }>(undefined)
  const shown = frames.find((f) => f.ready)
  const shownN = shown?.n
  const waiting = frames.find((f) => !f.ready)?.id

  // Fetched only while being viewed. The browser does not draw hidden frames, so preparation would never finish.
  useEffect(() => {
    if (!active || shownN === want) return
    let gone = false
    const fail = (message: string) => !gone && setProblem({ n: want, message })
    Promise.all([store.client.scenes.kit(), store.client.scenes.load(name, want)]).then(
      ([kit, source]) => {
        if (gone) return
        const id = ++ids.current
        setFrames((fs) => [...fs.filter((f) => f.ready), { id, n: want, kit, source, ready: false }])
      },
      (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      gone = true
      setFrames((fs) => (fs.some((f) => !f.ready) ? fs.filter((f) => f.ready) : fs))
    }
  }, [active, shownN, want, name, store, attempt])

  const drop = (id: number, n: number, message: string) => {
    setFrames((fs) => fs.filter((f) => f.id !== id))
    setProblem({ n, message })
  }
  const late = useRef<() => void>(undefined)
  useEffect(() => {
    late.current = () => waiting !== undefined && drop(waiting, want, t('scene.silent'))
  })
  useEffect(() => {
    if (waiting === undefined) return
    const timer = setTimeout(() => late.current?.(), READY_MS)
    return () => clearTimeout(timer)
  }, [waiting])

  useEffect(() => {
    for (const id of sends.current.keys()) if (!frames.some((f) => f.id === id)) sends.current.delete(id)
    for (const f of frames) if (f.ready) sends.current.get(f.id)?.({ kind: 'active', on: active })
    if (active) return
    const timer = setTimeout(() => setFrames([]), UNLOAD_MS)
    return () => clearTimeout(timer)
  }, [active, frames])

  const seatFor = (f: Frame) => (seat.current?.place === f.source.place?.name ? seat.current?.view : undefined)
  const hear = (f: Frame, m: SceneFrameMessage, send: SceneSend) => {
    sends.current.set(f.id, send)
    if (m.kind === 'loaded') {
      const { n: _, ...source } = f.source
      const view = seatFor(f)
      send({ kind: 'start', payload: { ...source, kit: f.kit, lang, ...(view ? { view } : {}) } })
    } else if (m.kind === 'ready' && !f.ready) {
      // Applies again whatever moved during preparation.
      const view = seatFor(f)
      if (view) send({ kind: 'view', view })
      setProblem(undefined)
      setFrames((fs) => fs.filter((x) => x.id === f.id).map((x) => ({ ...x, ready: true })))
    } else if (m.kind === 'error') {
      if (f.ready) setProblem({ n: f.n, message: m.message })
      else drop(f.id, f.n, m.message)
    } else if (m.kind === 'stats' && f.ready) {
      seat.current = { place: f.source.place?.name, view: m.view }
      setFps(m.fps)
    } else if (m.kind === 'leave' && f.ready) pane.current?.focus()
  }

  return (
    <div className="scene-pane" ref={pane} tabIndex={-1}>
      <div className="scene-stage">
        {frames.map((f) => (
          <SceneFrame
            key={f.id}
            title={f.source.settings.title}
            front={f.ready}
            onMessage={(m, send) => hear(f, m, send)}
          />
        ))}
        {!shown && !problem && <p className="scene-note">{t('scene.loading')}</p>}
      </div>
      {problem && (
        <div className="scene-problem" role="alert">
          <span>{t(shown && shown.n !== problem.n ? 'scene.kept' : 'scene.failed', { n: problem.n })}</span>
          <code>{problem.message}</code>
          <button
            onClick={() => {
              setProblem(undefined)
              if (shownN === want) setFrames([])
              setAttempt((a) => a + 1)
            }}
          >
            {t('scene.retry')}
          </button>
        </div>
      )}
      <div className="scene-bar">
        <button disabled={!shown} onClick={() => shown && sends.current.get(shown.id)?.({ kind: 'home' })}>
          {t('scene.home')}
        </button>
        <button onClick={() => void pane.current?.requestFullscreen?.().catch(() => {})}>{t('scene.full')}</button>
        <select
          aria-label={t('scene.version')}
          value={want}
          onChange={(e) => {
            const n = Number(e.target.value)
            setProblem(undefined)
            // Choosing the latest version also follows the next ones.
            setPicked(n === latest.n ? undefined : n)
          }}
        >
          {scene.versions.toReversed().map((v) => (
            <option key={v.n} value={v.n}>
              {t(v.n === latest.n ? 'scene.latestN' : 'scene.versionN', { n: v.n })}
            </option>
          ))}
        </select>
        <button onClick={() => store.openScene(undefined, t('scene.list'))}>{t('scene.list')}</button>
        <span className="scene-fps">{shown && fps !== undefined ? `${Math.round(fps)}fps` : ''}</span>
      </div>
    </div>
  )
}

function SceneList({ store }: { store: PitterStore }) {
  const { t } = useI18n()
  const scenes = usePitter(store, (s) => s.scenes)
  const [asking, setAsking] = useState<string>()
  return (
    <div className="scene-pane scene-list">
      <h2>{t('scene.list')}</h2>
      {scenes.length === 0 && <p className="scene-note">{t('scene.empty')}</p>}
      <ul>
        {scenes.map((s) => {
          const v = s.versions.at(-1)!
          return (
            <li key={s.name}>
              <button className="scene-open" onClick={() => store.openScene(s.name)}>
                <strong>{v.title}</strong>
                <span>
                  {s.name} · {t('scene.versionN', { n: v.n })} · {relativeTime(t, v.at)}
                </span>
              </button>
              {asking === s.name ? (
                <>
                  <button
                    className="scene-danger"
                    onClick={() => {
                      setAsking(undefined)
                      void store.deleteScene(s.name)
                    }}
                  >
                    {t('scene.deleteYes')}
                  </button>
                  <button onClick={() => setAsking(undefined)}>{t('scene.deleteNo')}</button>
                </>
              ) : (
                <button aria-label={t('scene.deleteOf', { title: v.title })} onClick={() => setAsking(s.name)}>
                  {t('scene.delete')}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
