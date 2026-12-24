import { LOG_LEVELS, type EmulatorDeviceSummary, type LogLevel, type LogLine, type LogSource } from '@pitter/protocol'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePitter, type LogTab, type PitterStore } from '../api/store.js'
import { tabTitle } from '../chrome/TabRow.js'
import { useI18n } from '../i18n/index.js'
import { useLog } from './useLog.js'
import './logs.css'

export const deviceSource = (deviceId: string): LogSource => ({ kind: 'device', deviceId })
export const deviceLabel = (d: Pick<EmulatorDeviceSummary, 'platform' | 'name'>) =>
  `${d.platform === 'ios' ? 'iOS' : 'Android'} · ${d.name}`

/** 시스템 로그를 켜도 고른 출처는 같다. */
const sourceKey = (s: LogSource) => (s.kind === 'device' ? s.deviceId : s.kind === 'page' ? `page:${s.pageId}` : 'app')

/** 로그 탭: 출처 하나의 최근 줄을 본다. */
export function LogPane({ store, tab, active }: { store: PitterStore; tab: LogTab; active: boolean }) {
  const { t } = useI18n()
  const [level, setLevel] = useState<LogLevel>('debug')
  const [query, setQuery] = useState('')
  const [paused, setPaused] = useState(false)
  const { source } = tab
  return (
    <div className="log-pane">
      <div className="log-bar">
        <SourcePicker store={store} tab={tab} active={active} />
        <select aria-label={t('logs.level')} value={level} onChange={(e) => setLevel(e.target.value as LogLevel)}>
          {LOG_LEVELS.map((l) => (
            <option key={l} value={l}>
              {t(`logs.level.${l}`)}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label={t('logs.find')}
          placeholder={t('logs.find')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {source.kind === 'device' && source.deviceId.startsWith('ios:') && (
          <label>
            <input
              type="checkbox"
              checked={source.system === true}
              onChange={(e) =>
                store.openLog(
                  { ...deviceSource(source.deviceId), ...(e.target.checked ? { system: true } : {}) },
                  tab.title,
                )
              }
            />
            {t('logs.system')}
          </label>
        )}
        <button aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
          {t(paused ? 'logs.resume' : 'logs.pause')}
        </button>
      </div>
      <LogLines
        key={JSON.stringify(source)}
        store={store}
        source={source}
        on={active && !paused}
        level={level}
        query={query}
      />
    </div>
  )
}

function SourcePicker({ store, tab, active }: { store: PitterStore; tab: LogTab; active: boolean }) {
  const { t } = useI18n()
  const localId = usePitter(store, (s) => s.hosts.find((h) => h.isLocal && h.state === 'connected')?.id)
  const pages = usePitter(store, (s) => s.browserPages)
  const tabs = usePitter(store, (s) => s.tabs)
  const [devices, setDevices] = useState<EmulatorDeviceSummary[]>([])
  const loading = useRef(false)
  const load = () => {
    if (!localId || loading.current) return
    loading.current = true
    store.client.devices
      .list(localId)
      .then(({ devices }) => setDevices(devices.filter((d) => d.state === 'booted')))
      // 기기 목록을 못 읽어도 다른 출처는 고를 수 있다. 까닭은 기기 고르기 창이 보인다.
      .catch(() => setDevices([]))
      .finally(() => (loading.current = false))
  }
  const latest = useRef(load)
  useEffect(() => {
    latest.current = load
  })
  useEffect(() => {
    if (active) latest.current()
  }, [active, localId])

  const choices: { group: 'apps' | 'devices' | 'pages'; label: string; source: LogSource }[] = [
    { group: 'apps', label: t('logs.app'), source: { kind: 'app' } },
    ...devices.map((d) => ({ group: 'devices' as const, label: deviceLabel(d), source: deviceSource(d.id) })),
    ...Object.values(pages).map((p) => ({
      group: 'pages' as const,
      label: p.title || p.url,
      source: { kind: 'page' as const, pageId: p.id },
    })),
  ]
  const key = sourceKey(tab.source)
  // 꺼진 기기나 닫힌 탭이어도 지금 보는 출처의 이름은 남긴다.
  if (!choices.some((c) => sourceKey(c.source) === key))
    choices.push({ group: tab.source.kind === 'page' ? 'pages' : 'devices', label: tab.title, source: tab.source })
  const terminals = tabs.filter((x) => x.kind === 'terminal')
  return (
    <select
      className="log-source"
      aria-label={t('logs.source')}
      value={key}
      // 그사이 켠 시뮬레이터가 보이게 한다.
      onFocus={load}
      onChange={(e) => {
        const { value } = e.target
        if (value.startsWith('terminal:')) return store.activate(value.slice('terminal:'.length))
        const c = choices.find((x) => sourceKey(x.source) === value)
        if (c) store.openLog(c.source, c.label)
      }}
    >
      {(['apps', 'devices', 'pages'] as const).map((g) => {
        const list = choices.filter((c) => c.group === g)
        return (
          list.length > 0 && (
            <optgroup key={g} label={t(`logs.group.${g}`)}>
              {list.map((c) => (
                <option key={sourceKey(c.source)} value={sourceKey(c.source)}>
                  {c.label}
                </option>
              ))}
            </optgroup>
          )
        )
      })}
      {terminals.length > 0 && (
        <optgroup label={t('logs.group.terminals')}>
          {terminals.map((x) => (
            <option key={x.id} value={`terminal:${x.id}`}>
              {tabTitle(x)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  )
}

function LogLines({
  store,
  source,
  on,
  level,
  query,
}: {
  store: PitterStore
  source: LogSource
  on: boolean
  level: LogLevel
  query: string
}) {
  const { t } = useI18n()
  const { lines, error, loaded, clear } = useLog(store.client, source, on)
  const box = useRef<HTMLDivElement>(null)
  /** 맨 아래를 보고 있으면 새 줄을 따라간다. 위로 올리면 그 자리에 둔다. */
  const [follow, setFollow] = useState(true)
  const min = LOG_LEVELS.indexOf(level)
  const wanted = query.trim().toLowerCase()
  const shown = lines.filter(
    (l) =>
      LOG_LEVELS.indexOf(l.level) >= min && (!wanted || `${l.from ?? ''} ${l.text}`.toLowerCase().includes(wanted)),
  )
  const last = shown.at(-1)?.seq
  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [follow, last, shown.length])
  return (
    <>
      {error && (
        <div role="alert" className="log-error">
          {error}
        </div>
      )}
      <div
        ref={box}
        className="log-lines"
        role="log"
        aria-live="off"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24)
        }}
      >
        {shown.map((l) => (
          <Row key={l.seq} line={l} />
        ))}
        {loaded && !error && shown.length === 0 && (
          <p className="log-empty">{t(lines.length ? 'logs.noMatch' : `logs.empty.${source.kind}`)}</p>
        )}
      </div>
      <div className="log-foot">
        <span>{t('logs.memory')}</span>
        {!follow && <button onClick={() => setFollow(true)}>{t('logs.latest')}</button>}
        <button onClick={clear}>{t('logs.clear')}</button>
      </div>
    </>
  )
}

const Row = memo(function Row({ line: l }: { line: LogLine }) {
  return (
    <div className="log-line" data-level={l.level}>
      <time>{l.at}</time>
      <span className="log-level">{l.level}</span>
      <span className="log-text">
        {l.from && <b>{l.from}</b>}
        {l.text}
      </span>
    </div>
  )
})
