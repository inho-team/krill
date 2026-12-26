import { Select } from '../theme/pick.js'
import { UsageCardPreview } from './UsageCardPreview.js'
import {
  historyProviders,
  historyRanges,
  type ActivityStats,
  type HistoryRange,
  type HistoryProvider,
  type HistoryReport,
  type HistorySnapshot,
  type TokenCounts,
  type UsageTotals,
} from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n, type Translate } from '../i18n/index.js'
import './usage-history.css'

type Props = { id: string; client: PitterClient['settings'] }
type Source = HistoryProvider | 'overview'
type Scope = 'orca' | 'all'
type Reports = Partial<Record<HistoryProvider, HistoryReport | null>>
const names = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', muse: 'Muse' }
const rangeLabel = (t: Translate, r: HistoryRange) =>
  r === 'all' ? t('settings.historyAlways') : t('settings.historyDays', { n: parseInt(r) })
const scopeLabel = (t: Translate, s: Scope) => t(s === 'orca' ? 'settings.historyOrca' : 'settings.historyAll')
const usd = (n: number | null) => (n === null ? '—' : n > 0 && n < 0.01 ? '< $0.01' : '$' + n.toFixed(2))

export function UsageHistory({ client, id }: Props) {
  const { t, lang } = useI18n()
  const [provider, select] = useState<Source>('overview')
  const [scope, setScope] = useState<Scope>('orca')
  const [range, setRange] = useState<HistoryRange>('30d')
  const [stats, show] = useState<ActivityStats | null>()
  const [busy, lock] = useState(false)
  useEffect(() => {
    let live = true
    client.history(id, { op: 'stats' }).then(
      (r) => {
        if (live && 'stats' in r) show(r.stats)
      },
      () => {
        if (live) show(null)
      },
    )
    return () => {
      live = false
    }
  }, [client, id])
  const minutes = stats ? Math.floor(stats.totalAgentTimeMs / 60000) : 0
  return (
    <section className="history-view quick-editor">
      {stats && (
        <div>
          <Metrics
            entries={[
              [t('settings.historyAgents'), stats.totalAgentsSpawned.toLocaleString(lang)],
              [t('settings.historyTime'), t('settings.historyHours', { h: Math.floor(minutes / 60), m: minutes % 60 })],
              [t('settings.historyPR'), stats.totalPRsCreated.toLocaleString(lang)],
            ]}
          />
          {stats.firstEventAt !== null && (
            <small>{t('settings.historySince', { date: new Date(stats.firstEventAt).toLocaleDateString(lang) })}</small>
          )}
        </div>
      )}
      <fieldset className="history-filters" disabled={busy}>
        <label data-setting="historyProvider">
          {t('settings.historyProvider')}
          <Select
            compact
            aria-label={t('settings.historyProvider')}
            value={provider}
            onChange={(v) => select(v)}
            options={[
              { value: 'overview', label: t('settings.historyOverview') },
              ...historyProviders.map((p) => ({ value: p, label: names[p] })),
            ]}
          />
        </label>
        <label data-setting="historyScope">
          {t('settings.historyScope')}
          <Select
            compact
            aria-label={t('settings.historyScope')}
            value={scope}
            onChange={(v) => setScope(v)}
            options={(['orca', 'all'] as const).map((s) => ({ value: s, label: scopeLabel(t, s) }))}
          />
        </label>
        <label data-setting="historyRange">
          {t('settings.historyRange')}
          <Select
            compact
            aria-label={t('settings.historyRange')}
            value={range}
            onChange={(v) => setRange(v)}
            options={historyRanges.map((r) => ({ value: r, label: rangeLabel(t, r) }))}
          />
        </label>
      </fieldset>
      <ReportsPanel key={scope + range} {...{ id, client, provider, select, scope, range, busy, lock }} />
    </section>
  )
}
function ReportsPanel({
  id,
  client,
  provider,
  select,
  scope,
  range,
  busy,
  lock,
}: Props & {
  provider: Source
  select: (p: Source) => void
  scope: Scope
  range: HistoryRange
  busy: boolean
  lock: (b: boolean) => void
}) {
  const { t, lang } = useI18n()
  const [reports, set] = useState<Reports>({})
  const [revision, refresh] = useState(0)
  const [failed, fail] = useState(false)
  useEffect(() => {
    let live = true
    const timers = new Set<ReturnType<typeof setTimeout>>()
    async function read(p: HistoryProvider) {
      let report: HistoryReport | null = null
      try {
        const r = await client.history(id, { op: 'read', provider: p, scope, range })
        if ('report' in r) report = r.report
      } catch {
        /* Separates errors by provider. */
      }
      if (!live) return
      set((prev) => ({ ...prev, [p]: report }))
      if (report?.scanning) {
        const timer = setTimeout(() => {
          timers.delete(timer)
          void read(p)
        }, 3000)
        timers.add(timer)
      }
    }
    for (const p of historyProviders) void read(p)
    return () => {
      live = false
      timers.forEach(clearTimeout)
    }
  }, [client, id, scope, range, revision])
  const shown = provider === 'overview' ? historyProviders : [provider]
  const enabled = shown.filter((p) => reports[p]?.enabled)
  const loading = shown.some((p) => reports[p] === undefined)
  const scanning = enabled.some((p) => reports[p]?.scanning)
  async function change(providers: readonly HistoryProvider[], track?: boolean) {
    if (busy) return
    if (
      track !== undefined &&
      !window.confirm(t(track ? 'settings.historyEnable' : 'settings.historyDisable', { name: names[providers[0]!] }))
    )
      return
    lock(true)
    fail(false)
    const results = await Promise.allSettled(
      providers.map(async (p) => {
        if (track !== undefined) await client.history(id, { op: 'track', provider: p, enabled: track })
        if (track !== false) await client.history(id, { op: 'refresh', provider: p })
      }),
    )
    fail(results.some((r) => r.status === 'rejected'))
    refresh((n) => n + 1)
    lock(false)
  }
  const snapshots = enabled.flatMap((p) => (reports[p]?.snapshot ? [reports[p]!.snapshot!] : []))
  return (
    <>
      <div className="history-providers" data-setting="historyTrack">
        {shown.map((p) => {
          const report = reports[p]
          return (
            <div key={p}>
              <button type="button" disabled={busy || provider === p} onClick={() => select(p)}>
                {names[p]}
              </button>
              {report === null ? (
                <small role="alert">{t('settings.historyFailed')}</small>
              ) : !report ? (
                <small>{t('usage.loading')}</small>
              ) : (
                <>
                  <span>
                    {report.enabled && report.snapshot
                      ? report.snapshot.summary.total.toLocaleString(lang) +
                        ' ' +
                        t('settings.historyUnit') +
                        ' · ' +
                        usd(report.snapshot.summary.cost) +
                        (report.snapshot.summary.partial ? ' *' : '')
                      : t(report.enabled ? 'settings.historyOn' : 'settings.historyDisabled')}
                  </span>
                  <label className="quick-check">
                    <input
                      type="checkbox"
                      aria-label={names[p] + ' ' + t('settings.historyTrack')}
                      disabled={busy || report.scanning}
                      checked={report.enabled}
                      onChange={(e) => void change([p], e.target.checked)}
                    />
                    {t('settings.historyTrack')}
                  </label>
                  {report.enabled && (
                    <small>
                      {report.scanning
                        ? t('settings.historyScan')
                        : report.updated
                          ? t('settings.historyUpdated', { date: new Date(report.updated).toLocaleString(lang) })
                          : t('settings.historyUnscanned')}
                      {report.failed && ' · ' + t('settings.historyScanError')}
                    </small>
                  )}
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="cleanup-actions">
        {enabled.length > 0 && (
          <button disabled={loading || busy || scanning} onClick={() => void change(enabled)}>
            {busy || scanning
              ? t('settings.historyScan')
              : t(provider === 'overview' ? 'settings.historyRefreshAll' : 'settings.historyRefresh')}
          </button>
        )}
        {(shown.some((p) => reports[p] === null) || failed) && (
          <button
            disabled={busy}
            onClick={() => {
              fail(false)
              refresh((n) => n + 1)
            }}
          >
            {t('compare.retry')}
          </button>
        )}
      </div>
      {failed && <div role="alert">{t('settings.historyFailed')}</div>}
      {!loading && provider === 'overview' && shown.some((p) => reports[p] === null) && (
        <small>{t('settings.historyPartial')}</small>
      )}
      {!loading && snapshots.length > 0 && (
        <ReportBody key={provider + revision} {...{ snapshots, provider, range, scope }} />
      )}
    </>
  )
}

function Metrics({ entries }: { entries: [string, string][] }) {
  return (
    <dl className="history-metrics">
      {entries.map(([title, value]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
export function combineUsage(snapshots: HistorySnapshot[]) {
  const days = new Map<string, number>()
  const sums = { total: 0, input: 0, read: 0, write: 0, output: 0, reasoning: 0, sessions: 0 }
  let cost: number | null = null
  let partial = false
  for (const { summary, daily } of snapshots) {
    for (const key of Object.keys(sums) as (keyof typeof sums)[]) sums[key] += summary[key]
    if (summary.cost !== null) cost = (cost ?? 0) + summary.cost
    if (summary.partial || (summary.cost === null && summary.total > 0)) partial = true
    for (const { day, total } of daily) days.set(day, (days.get(day) ?? 0) + total)
  }
  return { ...sums, cost, partial, days: [...days].sort(([a], [b]) => a.localeCompare(b)) }
}

function ReportBody({
  provider,
  snapshots,
  range,
  scope,
}: {
  provider: Source
  snapshots: HistorySnapshot[]
  range: HistoryRange
  scope: Scope
}) {
  const { t, lang } = useI18n()
  const n = (v: number) => v.toLocaleString(lang)
  const [preview, toggle] = useState(false)
  const [copied, copy] = useState<boolean>()
  const [tab, setTab] = useState<'models' | 'projects' | 'recent' | 'daily'>('models')
  const total = combineUsage(snapshots)
  const single = provider === 'overview' ? undefined : snapshots[0]
  const active = total.days.filter(([, v]) => v > 0).length
  if (!total.sessions && !total.total) return <p>{t('settings.historyEmpty')}</p>
  const metrics: [string, string][] = [
    [t('settings.historyTokens'), n(total.total)],
    [t('settings.historySessionCount'), n(total.sessions)],
    [t('settings.historyActive'), n(active)],
    [t('settings.historyCost'), usd(total.cost) + (total.partial && total.cost !== null ? ' *' : '')],
    [t('settings.historyInput'), n(total.input)],
    [t('settings.historyOutput'), n(total.output)],
    [t('settings.historyRead'), n(total.read)],
  ]
  if (provider === 'claude' || !single) metrics.push([t('settings.historyWrite'), n(total.write)])
  if (provider !== 'claude') metrics.push([t('settings.historyReasoning'), n(total.reasoning)])
  if (single) {
    const s = single.summary
    metrics.push([t(provider === 'claude' ? 'settings.historyTurns' : 'settings.historyEvents'), n(s.actions)])
    if (s.cacheReuseRate !== null) metrics.push([t('settings.historyReuse'), Math.round(s.cacheReuseRate * 100) + '%'])
    if (s.zeroCacheReadTurns !== null && s.actions)
      metrics.push([t('settings.historyZero'), Math.round((s.zeroCacheReadTurns * 100) / s.actions) + '%'])
  }
  const max = total.days.reduce((m, [, v]) => Math.max(m, v), 1)
  const tabs = {
    models: t('settings.historyModel'),
    projects: t('settings.historyProject'),
    recent: t('settings.historySessions'),
    daily: t('settings.historyDaily'),
  }
  const pricing =
    provider === 'muse'
      ? t('settings.historyNoCost')
      : t('settings.historyPriced') +
        (total.partial ? ' ' + t('settings.historyMissing') : '') +
        (provider === 'opencode' || provider === 'overview' ? ' ' + t('settings.historyOpenCode') : '')
  async function copySummary() {
    try {
      await navigator.clipboard.writeText(
        [
          provider === 'overview' ? t('settings.historyOverview') : names[provider],
          scopeLabel(t, scope),
          rangeLabel(t, range),
          ...metrics.map((row) => row.join(' · ')),
          pricing,
        ].join('\n'),
      )
      copy(true)
    } catch {
      copy(false)
    }
  }
  const reportControls = () => (
    <>
      <div className="history-chart" data-setting="historyDaily">
        <strong>{t('settings.historyDaily')}</strong>
        <div className="history-bars" role="img" aria-label={t('settings.historyDaily')}>
          {total.days.map(([day, v]) => (
            <span
              key={day}
              title={day + ' · ' + n(v)}
              style={{ height: v ? Math.max(2, (v / max) * 100) + '%' : '0' }}
            />
          ))}
        </div>
        <div className="history-axis">
          <span>{total.days[0]?.[0]}</span>
          <span>{total.days.at(-1)?.[0]}</span>
        </div>
      </div>
      <div className="cleanup-actions">
        <button onClick={() => void copySummary()}>{t('settings.historyCopy')}</button>
        {single && total.days.length > 0 && (
          <button aria-expanded={preview} onClick={() => toggle(!preview)}>
            {t('settings.historyImage')}
          </button>
        )}
        {copied !== undefined && (
          <small role="status">{t(copied ? 'settings.historyCopied' : 'settings.historyCopyFailed')}</small>
        )}
      </div>
      {preview && provider !== 'overview' && (
        <UsageCardPreview
          title={names[provider]}
          subtitle={scopeLabel(t, scope) + ' · ' + rangeLabel(t, range)}
          metrics={metrics}
          days={total.days}
        />
      )}
      {single && (
        <label>
          {t('settings.historyDetails')}
          <Select
            compact
            aria-label={t('settings.historyDetails')}
            value={tab}
            onChange={(v) => setTab(v)}
            options={Object.entries(tabs).map(([v, label]) => ({ value: v, label: label }))}
          />
        </label>
      )}
    </>
  )
  const reportTable = () => (
    <>
      <div className="history-table" aria-label={single ? tabs[tab] : tabs.daily} role="region" tabIndex={0}>
        {!single || tab === 'daily'
          ? total.days
              .slice()
              .reverse()
              .map(([day, v]) => (
                <div key={day}>
                  <span>{day}</span>
                  <strong>
                    {n(v)} {t('settings.historyUnit')}
                  </strong>
                </div>
              ))
          : tab === 'recent'
            ? single.recent.map((row, i) => (
                <div key={i}>
                  <span>
                    {row.project} · {row.model ?? '—'} {row.branch ? ' · ' + row.branch : ''}
                  </span>
                  <strong>
                    {n(row.total)} {t('settings.historyUnit')}
                  </strong>
                  <small>
                    {new Date(row.at).toLocaleString(lang)} · {t('settings.historyMinutes', { n: row.minutes })} ·{' '}
                    {t(provider === 'claude' ? 'settings.historyTurns' : 'settings.historyEvents')} {n(row.actions)} ·{' '}
                    {tokenInfo(t, row, lang)}
                  </small>
                </div>
              ))
            : single[tab].map((row, i) => <Breakdown key={i} row={row} />)}
        {single && !single[tab].length && <small>{t('settings.historyEmpty')}</small>}
      </div>
    </>
  )
  return (
    <>
      <div data-setting="historyTokens">
        <Metrics entries={metrics} />
      </div>
      <small data-setting="historyCost">{pricing}</small>
      {reportControls()}
      {reportTable()}
    </>
  )
}
function tokenInfo(t: Translate, row: TokenCounts, lang: string) {
  return [
    t('settings.historyInput') + ' ' + row.input.toLocaleString(lang),
    t('settings.historyOutput') + ' ' + row.output.toLocaleString(lang),
    t('settings.historyRead') + ' ' + row.read.toLocaleString(lang),
    ...(row.write ? [t('settings.historyWrite') + ' ' + row.write.toLocaleString(lang)] : []),
    ...(row.reasoning ? [t('settings.historyReasoning') + ' ' + row.reasoning.toLocaleString(lang)] : []),
  ].join(' · ')
}
function Breakdown({ row }: { row: UsageTotals & { label: string } }) {
  const { t, lang } = useI18n()
  return (
    <div>
      <span>{row.label}</span>
      <strong>
        {row.total.toLocaleString(lang)} {t('settings.historyUnit')} · {usd(row.cost)}
      </strong>
      <small>
        {t('settings.historySessionCount')} {row.sessions} · {tokenInfo(t, row, lang)}
        {row.inferred && ' · ' + t('settings.historyInferred')}
      </small>
    </div>
  )
}
