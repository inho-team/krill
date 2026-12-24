import { useState } from 'react'
import type {
  BindingEdit,
  ProjectIntegrations as State,
  ProjectRemote,
  ProjectSyncResult,
  ProjectPreferences,
} from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const address = (r: ProjectRemote) => [r.host ?? 'github.com', r.owner, r.repo].join('/')
type Choice = { value: string; label: string; disabled?: boolean }
function Picker({
  setting,
  value,
  choices,
  empty,
  hint,
  save,
}: {
  setting: BindingEdit['key']
  value: Choice | null
  choices: Choice[]
  empty: string
  hint: string
  save: (index: number) => void
}) {
  const { t } = useI18n()
  const initial = value?.value ?? ''
  const [picked, select] = useState(initial)
  const label = t(`settings.${setting}`)
  const index = choices.findIndex((c) => c.value === picked)
  return (
    <div data-setting={setting}>
      <label>
        <span>{label}</span>
        <select aria-label={label} value={picked} onChange={(e) => select(e.target.value)}>
          <option value="">{empty}</option>
          {value && !choices.some((c) => c.value === initial) && (
            <option value={initial} disabled>
              {value.label} · {t('binding.missing')}
            </option>
          )}
          {choices.map((c, i) => (
            <option key={i} disabled={c.disabled} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <small>{hint}</small>
      </label>
      <div className="cleanup-actions">
        <button
          disabled={picked === initial || (!!picked && (index < 0 || choices[index]?.disabled))}
          onClick={() => save(index)}
        >
          {t(setting === 'ghAccount' ? 'binding.saveGit' : 'binding.saveJira')}
        </button>
      </div>
    </div>
  )
}
export function ProjectIntegrations({
  host,
  project,
  client,
  busy,
}: {
  host: string
  project: ProjectPreferences
  client: PitterClient['settings']
  busy: boolean
}) {
  const { t } = useI18n()
  const [data, set] = useState<State>()
  const [loading, wait] = useState(false)
  const [error, fail] = useState('')
  const [status, report] = useState('')
  const [result, finish] = useState<ProjectSyncResult>()
  const id = project.id
  async function request(action: () => Promise<void>, message: string) {
    if (busy || loading) return
    wait(true)
    fail('')
    report('')
    finish(undefined)
    try {
      await action()
    } catch {
      fail(message)
    } finally {
      wait(false)
    }
  }
  function load() {
    const refresh = !!data
    set(undefined)
    void request(async () => set(await client.integrations(host, { id, refresh })), t('binding.loadError'))
  }
  function save(change: BindingEdit) {
    if (!data) return
    void request(async () => {
      const next = await client.changeBinding(host, change)
      const merged = { ...data, ...next }
      if (change.key === 'ghAccount') delete merged.issueSource
      set(merged)
      report(t('binding.saved'))
    }, t('binding.saveError'))
  }
  const gh = data?.accounts
  const jira = data?.jira
  const picked = data?.ghAccount
  const selected = data?.defaultJiraProject
  const active = data?.upstream
  const sync = () => {
    if (
      !active ||
      !window.confirm(t('binding.confirm', { name: project.values.displayName, upstream: address(active) }))
    )
      return
    void request(
      async () => finish(await client.syncFork(host, { id, upstream: active, confirmed: true })),
      t('binding.syncError'),
    )
  }
  const ghHint = !gh
    ? 'unavailable'
    : gh.capability !== 'supported'
      ? 'unsupported'
      : !gh.items.length
        ? 'noAccounts'
        : 'ghHint'
  const jiraHint = !jira
    ? 'unavailable'
    : !jira.connected
      ? 'disconnected'
      : !jira.items.length
        ? 'noProjects'
        : 'jiraHint'
  return (
    <section
      aria-label={t('settings.projectIntegrations')}
      className="quick-editor hook-editor"
      data-setting="projectIntegrations"
    >
      <h3 className="settings-caption">{t('settings.projectIntegrations')}</h3>
      <fieldset disabled={busy || loading}>
        <div className="cleanup-actions">
          <button onClick={load}>{t(data ? 'binding.refresh' : 'binding.load')}</button>
        </div>
        {loading && <span role="status">{t('binding.busy')}</span>}
        {error && <span role="alert">{error}</span>}
        {status && <span role="status">{status}</span>}
        {data && (
          <>
            <Picker
              key={'gh' + JSON.stringify(picked)}
              setting="ghAccount"
              hint={t(`binding.${ghHint}`)}
              empty={t('binding.ambient')}
              value={
                picked
                  ? { value: JSON.stringify([picked.host, picked.user]), label: picked.user + ' · ' + picked.host }
                  : null
              }
              choices={(gh?.items ?? []).map((a) => ({
                value: JSON.stringify([a.host, a.user]),
                label:
                  a.user +
                  ' · ' +
                  a.host +
                  (a.active ? ' · ' + t('binding.active') : '') +
                  (a.source === 'env' ? ' · ' + t('binding.env') : ''),
                disabled: gh?.capability !== 'supported' || a.source !== 'keyring',
              }))}
              save={(i) => {
                const a = gh?.items[i]
                save({
                  id,
                  key: 'ghAccount',
                  previous: picked ?? null,
                  value: a ? { host: a.host, user: a.user } : null,
                  confirmed: true,
                })
              }}
            />
            <Picker
              key={'jira' + JSON.stringify(selected)}
              setting="defaultJiraProject"
              hint={t(`binding.${jiraHint}`)}
              empty={t('binding.noDefault')}
              value={
                selected
                  ? {
                      value: JSON.stringify([selected.siteId, selected.id]),
                      label: selected.key + ' · ' + selected.name + ' · ' + selected.siteId,
                    }
                  : null
              }
              choices={(jira?.items ?? []).map((p) => ({
                value: JSON.stringify([p.siteId, p.id]),
                label: p.key + ' · ' + p.name + ' · ' + (p.siteName || p.siteId),
              }))}
              save={(i) => {
                const p = jira?.items[i]
                save({
                  id,
                  key: 'defaultJiraProject',
                  previous: selected ?? null,
                  value: p ? { siteId: p.siteId, id: p.id, key: p.key, name: p.name } : null,
                  confirmed: true,
                })
              }}
            />
            <div data-setting="upstream" style={{ overflowWrap: 'anywhere' }}>
              <div>
                {t('binding.source')} ·{' '}
                {data.issueSource
                  ? address(data.issueSource)
                  : t(data.issueSource === null ? 'binding.none' : 'binding.refreshSource')}
              </div>
              <div>
                {t('settings.upstream')} · {active ? address(active) : t('binding.none')}
              </div>
              {active && (
                <>
                  <small>{t('binding.syncHint')}</small>
                  <div className="cleanup-actions">
                    <button onClick={sync}>{t('settings.syncFork')}</button>
                  </div>
                </>
              )}
              {result && (
                <div role="status">
                  {result.status === 'blocked'
                    ? t(`fork.${result.reason ?? 'blocked'}`)
                    : t(`fork.${result.status}`, { branch: result.branchName ?? 'origin', count: result.behind })}
                </div>
              )}
            </div>
          </>
        )}
      </fieldset>
    </section>
  )
}
