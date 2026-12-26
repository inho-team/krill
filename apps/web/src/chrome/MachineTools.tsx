import { useAwake } from '../settings/useAwake.js'
import type { CliUpdate, HostSummary, MachinePort } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { engineOf } from '../agent/EngineMark.js'
import type { AwakeSetting, PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CupIcon, DownloadIcon, PlugIcon, PulseIcon } from '../theme/icons.js'
import { AppUpdateTool } from './AppUpdateTool.js'
import { StatusMenu } from './StatusMenu.js'
import { useMachine, type Reading } from './useMachine.js'

const PORTS_MS = 30_000
const RESOURCES_MS = 5_000
const UPDATES_MS = 60 * 60_000

type Props = {
  client: PitterClient
  hosts: HostSummary[]
  checkUpdates?: boolean
  openTerminals: number
  notify(e: unknown): void
  /** Opens an address on this computer in the app's browser. */
  /** hostId: the device that the address's localhost refers to. */
  onOpenUrl(url: string, hostId?: string): void
  /** The worktree's name (with its repository). undefined if unknown. */
  nameOf(hostId: string, worktreeId: string): string | undefined
}

/** Right side of the status bar: keep awake, resources, ports, agent updates, new Pitter version. */
export function MachineTools(p: Props) {
  const connected = p.hosts.filter((h) => h.state === 'connected')
  return (
    <>
      <AwakeTool notify={p.notify} />
      <ResourcesTool {...p} hosts={connected} />
      <PortsTool {...p} hosts={connected} />
      {p.checkUpdates !== false && <UpdatesTool {...p} hosts={connected} />}
      <AppUpdateTool notify={p.notify} />
    </>
  )
}

/** Used only when the desktop app (preload) provides it. Absent in browsers and phones. */
function AwakeTool({ notify }: Pick<Props, 'notify'>) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const { state, update, busy } = useAwake(open)
  if (!state) return null
  const set = (s: AwakeSetting) => void update(s).catch(notify)
  const modes = [
    { mode: 'on', name: t('awake.on'), hint: t('awake.onHint') },
    { mode: 'agents', name: t('awake.agents'), hint: t('awake.agentsHint') },
    { mode: 'off', name: t('awake.off'), hint: t('awake.offHint') },
  ] as const
  const current = modes.find((m) => m.mode === state.mode)!
  return (
    <StatusMenu
      icon={<CupIcon size={16} />}
      label={`${t('awake.title')} · ${current.name}`}
      title={t('awake.title')}
      on={state.active}
      onOpen={setOpen}
    >
      {modes.map((m) => (
        <label key={m.mode}>
          <input
            type="radio"
            disabled={busy}
            name="awake"
            checked={state.mode === m.mode}
            onChange={() => set({ mode: m.mode, screen: state.screen })}
          />
          <span>
            {m.name}
            <small>{m.hint}</small>
          </span>
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={state.screen && state.mode !== 'off'}
          disabled={busy || state.mode === 'off'}
          onChange={(e) => set({ mode: state.mode, screen: e.target.checked })}
        />
        {t('awake.screen')}
      </label>
      {state.active && <p role="status">{t('awake.now')}</p>}
    </StatusMenu>
  )
}

/** One group per device. Says so while loading or when it could not be read. */
function PerHost<T>(p: {
  hosts: HostSummary[]
  readings: Record<string, Reading<T>>
  children(value: T, host: HostSummary): ReactNode
}) {
  const { t } = useI18n()
  if (!p.hosts.length) return <p>{t('machine.none')}</p>
  return p.hosts.map((h) => {
    const r = p.readings[h.id]
    return (
      <section key={h.id} aria-label={h.name}>
        <h4>{h.name}</h4>
        {r?.value ? (
          p.children(r.value, h)
        ) : (
          <p>{r?.error ? t('machine.failed', { message: r.error }) : t('machine.loading')}</p>
        )}
      </section>
    )
  })
}

/** Shows values divided by 1024 as GB and MB, like macOS. */
export const sizeText = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)}GB` : `${Math.round(bytes / 1024 ** 2)}MB`

function ResourcesTool({ client, hosts, openTerminals, nameOf }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const ids = hosts.map((h) => h.id)
  const { readings } = useMachine(ids, (id) => client.machine.resources(id), open ? RESOURCES_MS : 0)
  return (
    <StatusMenu
      icon={<PulseIcon size={16} />}
      label={t('machine.resources')}
      title={t('machine.resources')}
      onOpen={setOpen}
    >
      <p>{t('machine.terminals', { count: openTerminals })}</p>
      <PerHost hosts={hosts} readings={readings}>
        {(r, h) => {
          // orca counts one core as 100. Converts so that the whole computer is 100.
          const cpu = (n: number) => Math.round(n / Math.max(1, r.cores))
          const percent = Math.round(r.memory.percent)
          const memory = t('machine.memory', {
            used: sizeText(r.memory.used),
            total: sizeText(r.memory.total),
            percent,
          })
          return (
            <>
              <p>{memory}</p>
              <div
                role="meter"
                aria-label={memory}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="status-meter"
              >
                <span
                  style={{
                    width: `${Math.min(100, percent)}%`,
                    background: percent >= 90 ? 'var(--redtext)' : percent >= 75 ? 'var(--hash)' : 'var(--green)',
                  }}
                />
              </div>
              <p>{t('machine.orca', { memory: sizeText(r.orca.memory), cpu: cpu(r.orca.cpu) })}</p>
              {[...r.worktrees]
                .sort((a, b) => b.memory - a.memory)
                .slice(0, 8)
                .map((w) => (
                  <div key={w.worktreeId} className="status-row">
                    <span>{nameOf(h.id, w.worktreeId) ?? `${w.repo} / ${w.name}`}</span>
                    <small>{t('machine.use', { memory: sizeText(w.memory), cpu: cpu(w.cpu) })}</small>
                  </div>
                ))}
            </>
          )
        }}
      </PerHost>
    </StatusMenu>
  )
}

function PortsTool({ client, hosts, notify, onOpenUrl, nameOf }: Props) {
  const { t } = useI18n()
  const { readings, read } = useMachine(
    hosts.map((h) => h.id),
    (id) => client.machine.ports(id),
    PORTS_MS,
  )
  const [asking, setAsking] = useState<{ hostId: string; port: MachinePort }>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const count = hosts.reduce(
    (n, h) => n + (readings[h.id]?.value?.ports.filter((x) => x.kind === 'workspace').length ?? 0),
    0,
  )
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => setResult(t('ports.copied')), notify)
  const stop = async (hostId: string, port: MachinePort) => {
    setBusy(true)
    try {
      const r = await client.machine.stopPort(hostId, { pid: port.pid!, port: port.port })
      setResult(r.state === 'refused' ? t('ports.refused', { reason: r.reason }) : '')
    } catch (e) {
      notify(e)
    } finally {
      setBusy(false)
      setAsking(undefined)
      void read(hostId)
    }
  }
  const row = (h: HostSummary, x: MachinePort) => (
    <div key={x.id}>
      <div className="status-row">
        <span>
          <span className="mono" style={{ color: 'var(--text)' }}>
            {x.port}
          </span>{' '}
          <small>{x.process}</small>
        </span>
        <button
          className="status-act"
          aria-label={t('ports.open', { port: x.port })}
          onClick={() => onOpenUrl(x.url, h.id)}
        >
          {t('ports.openShort')}
        </button>
        <button className="status-act" aria-label={t('ports.copy', { port: x.port })} onClick={() => void copy(x.url)}>
          {t('ports.copyShort')}
        </button>
        {x.kind === 'workspace' && x.pid !== undefined && (
          <button
            className="status-act"
            data-danger
            aria-label={t('ports.stop', { port: x.port })}
            onClick={() => setAsking({ hostId: h.id, port: x })}
          >
            {t('ports.stopYes')}
          </button>
        )}
      </div>
      {asking?.hostId === h.id && asking.port.id === x.id && (
        <div role="alertdialog" aria-label={t('ports.stop', { port: x.port })} className="status-confirm">
          {t('ports.confirm', {
            port: x.port,
            process: asking.port.process ?? t('ports.process'),
            pid: asking.port.pid ?? '',
          })}
          <div>
            <button className="status-act" autoFocus disabled={busy} onClick={() => setAsking(undefined)}>
              {t('device.cancel')}
            </button>
            <button
              className="status-act"
              data-danger
              disabled={busy}
              onClick={() => void stop(asking.hostId, asking.port)}
            >
              {t('ports.stopYes')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
  return (
    <StatusMenu
      icon={<PlugIcon size={16} />}
      label={t('ports.count', { count })}
      title={t('ports.title')}
      count={count}
      onOpen={(open) => {
        setAsking(undefined)
        setResult('')
        if (open) for (const h of hosts) void read(h.id)
      }}
    >
      {result && <p role="status">{result}</p>}
      <PerHost hosts={hosts} readings={readings}>
        {(r, h) => {
          const mine = new Map<string, MachinePort[]>()
          for (const x of r.ports)
            if (x.owner) mine.set(x.owner.worktreeId, [...(mine.get(x.owner.worktreeId) ?? []), x])
          const others = r.ports.filter((x) => !x.owner)
          return (
            <>
              {r.unavailable && <p>{t('machine.failed', { message: r.unavailable })}</p>}
              {!h.isLocal && r.ports.length > 0 && <small>{t('ports.elsewhere')}</small>}
              {mine.size === 0 && !r.unavailable && <p>{t('ports.empty')}</p>}
              {[...mine].map(([worktreeId, list]) => (
                <div key={worktreeId}>
                  <small>{nameOf(h.id, worktreeId) ?? list[0]!.owner!.name}</small>
                  {list.map((x) => row(h, x))}
                </div>
              ))}
              {others.length > 0 && (
                <details>
                  <summary>{t('ports.others', { count: others.length })}</summary>
                  {others.map((x) => row(h, x))}
                </details>
              )}
            </>
          )
        }}
      </PerHost>
    </StatusMenu>
  )
}

/** Shown only when there is something to upgrade. Nothing runs until it is pressed. */
function UpdatesTool({ client, hosts, notify, onOpenUrl }: Props) {
  const { t } = useI18n()
  const { readings, read } = useMachine(
    hosts.map((h) => h.id),
    (id) => client.machine.updates(id),
    UPDATES_MS,
  )
  const [running, setRunning] = useState<string>()
  const [failed, setFailed] = useState<Record<string, string>>({})
  const [result, setResult] = useState('')
  const found = hosts.flatMap((h) => (readings[h.id]?.value?.updates ?? []).map((u) => ({ h, u })))
  if (!found.length) return null
  const keyOf = (h: HostSummary, u: CliUpdate) => `${h.id}\n${u.agent}`
  const run = async (list: typeof found) => {
    for (const { h, u } of list) {
      const key = keyOf(h, u)
      setRunning(key)
      try {
        const r = await client.machine.runUpdate(h.id, u.agent)
        setFailed((all) => {
          const next = { ...all }
          if (r.state === 'failed') next[key] = r.output
          else delete next[key]
          return next
        })
        await read(h.id)
      } catch (e) {
        // Disconnected or not unlocked. Does not go on with the rest.
        notify(e)
        break
      }
    }
    setRunning(undefined)
  }
  const runnable = found.filter((x) => x.u.how.kind === 'run')
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setResult(t('ports.copied')), notify)
  return (
    <StatusMenu
      icon={<DownloadIcon size={16} />}
      label={t('updates.count', { count: found.length })}
      title={t('updates.title')}
      count={found.length}
      on
    >
      {result && <p role="status">{result}</p>}
      {hosts.map((h) => {
        const list = found.filter((x) => x.h.id === h.id)
        if (!list.length) return null
        return (
          <section key={h.id} aria-label={h.name}>
            <h4>{h.name}</h4>
            {list.map(({ u }) => {
              const name = engineOf(u.agent).name
              const key = keyOf(h, u)
              return (
                <div key={u.agent}>
                  <div className="status-row">
                    <span>
                      <span style={{ color: 'var(--text)' }}>{name}</span>{' '}
                      <small>
                        {u.installed} → {u.latest}
                      </small>
                    </span>
                    {u.how.kind === 'run' ? (
                      <button
                        className="status-act"
                        aria-label={t('updates.run', { name })}
                        title={u.how.text}
                        disabled={running !== undefined}
                        onClick={() => void run([{ h, u }])}
                      >
                        {t(running === key ? 'updates.running' : 'updates.short')}
                      </button>
                    ) : u.how.kind === 'command' ? (
                      <button
                        className="status-act"
                        aria-label={t('updates.copy', { name })}
                        title={u.how.text}
                        onClick={() => void copy(u.how.text)}
                      >
                        {t('updates.copyShort')}
                      </button>
                    ) : u.how.kind === 'page' ? (
                      <button
                        className="status-act"
                        aria-label={t('updates.page', { name })}
                        onClick={() => onOpenUrl(u.how.text)}
                      >
                        {t('updates.pageShort')}
                      </button>
                    ) : null}
                  </div>
                  {u.how.kind === 'note' && <small>{u.how.text}</small>}
                  {failed[key] !== undefined && (
                    <div role="alert" className="status-confirm">
                      {t('updates.failed')}
                      <pre style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap', fontSize: 11 }}>
                        {failed[key]!.slice(-600)}
                      </pre>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        )
      })}
      {runnable.length > 1 && (
        <div className="status-row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
          <span />
          <button className="status-act" disabled={running !== undefined} onClick={() => void run(runnable)}>
            {t('updates.all')}
          </button>
        </div>
      )}
    </StatusMenu>
  )
}
