import { terminalPaletteNames } from '@pitter/protocol'
import type { HostPreference, HostPreferences, HostPreferenceState, HostSummary } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { hostGroups } from './preference-groups.js'

type Client = PitterClient['settings']
export function DevicePicker({
  hosts,
  id,
  setSelected,
  children,
}: {
  hosts: HostSummary[]
  id: string | undefined
  setSelected(id: string): void
  children: (id: string) => React.ReactNode
}) {
  const { t } = useI18n()
  const connected = hosts.filter((h) => h.state === 'connected')
  if (!connected.length) return <p role="status">{t('hostPrefs.unavailable')}</p>
  return (
    <>
      <div className="prefs-list host-picker">
        <label>
          <span>{t('hostPrefs.device')}</span>
          <select value={id ?? ''} onChange={(e) => setSelected(e.target.value)}>
            {!connected.some((h) => h.id === id) && (
              <option value={id ?? ''} disabled>
                {t('settings.hostOffline')}
              </option>
            )}
            {connected.map((h) => (
              <option value={h.id} key={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>{t('hostPrefs.scope')}</span>
      {id && connected.some((h) => h.id === id) && children(id)}
    </>
  )
}

const choices = {
  externalTrees: ['hide', 'show'],
  googleSignIn: ['auto', 'agy', 'orca'],
  minimaxRegion: ['overseas', 'cn'],
  zcodeSite: ['zai', 'bigmodel'],
  agentSurface: ['chat', 'terminal'],
  botFollowUps: ['queue', 'steer'],
  idleMinutes: [15, 30, 60, 120, 240, 480, 1440, 0],
  branchPrefix: ['git-username', 'none', 'custom'],
  refreshReviews: ['default', 'reduced', 'minimal', 'off'],
  defaultTasks: ['github', 'gitlab', 'linear', 'jira'],
  taskView: ['issues', 'my-issues', 'prs', 'my-prs', 'review', 'all'],
} as const
export function HostOptions({ client, id }: { id: string; client: Client }) {
  const { t } = useI18n()
  const [state, setState] = useState<HostPreferenceState>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    client.host(id).then(
      (v) => {
        if (live) setState(v)
      },
      (e) => {
        if (live) setError(String(e))
      },
    )
    return () => {
      live = false
    }
  }, [client, id, attempt])
  async function change(patch: HostPreferences) {
    setSaving(true)
    try {
      setState(await client.changeHost(id, patch))
    } catch (e) {
      setError(String(e))
    } finally {
      setSaving(false)
    }
  }
  if (error)
    return (
      <div role="alert" style={{ color: 'var(--redtext)' }}>
        {error}{' '}
        <button
          onClick={() => {
            setState(undefined)
            setError('')
            setAttempt((v) => v + 1)
          }}
        >
          {t('compare.retry')}
        </button>
      </div>
    )
  if (!state) return <div role="status">{t('hostPrefs.loading')}</div>
  if (!Object.keys(state.values).length) return <div role="status">{t('hostPrefs.empty')}</div>
  function control(key: HostPreference, value: NonNullable<HostPreferences[HostPreference]>, disabled: boolean) {
    const label = t(`hostPrefs.${key}`)
    if (Array.isArray(value)) return null
    if (typeof value === 'boolean')
      return (
        <input
          type="checkbox"
          aria-label={label}
          disabled={disabled}
          checked={value}
          onChange={(e) => {
            const checked = e.target.checked
            if (
              checked &&
              (key === 'deleteChats' || key === 'deleteTranscripts' || key === 'deleteCombined') &&
              !window.confirm(label + '\n\n' + t('hostPrefs.historyWarning'))
            )
              return
            void change({ [key]: checked })
          }}
        />
      )
    if (key === 'darkPalette' || key === 'lightPalette') {
      return (
        <select
          aria-label={label}
          value={value}
          disabled={disabled || (key === 'lightPalette' && state?.values.separateLightTheme === false)}
          onChange={(e) => void change({ [key]: e.target.value })}
        >
          {!terminalPaletteNames.some((name) => name === value) && (
            <option disabled value={value}>
              {value || t('settings.default')}
            </option>
          )}
          {terminalPaletteNames.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      )
    }
    if (key === 'workerDepth') return <output>{value}</output>
    const visible = state?.values.visibleProviders
    const opts = key === 'defaultTasks' && visible ? visible : choices[key as keyof typeof choices]
    return (
      <select
        aria-label={label}
        disabled={disabled}
        value={value}
        onChange={(e) => void change({ [key]: opts[e.target.selectedIndex] })}
      >
        {opts.map((v) => (
          <option key={v} value={v} disabled={v === 'custom' && !state?.writable.includes('customPrefix')}>
            {typeof v === 'number'
              ? v
                ? t('hostPrefs.minutes', { n: v })
                : t('hostPrefs.never')
              : t(`hostPrefs.${v}`)}
          </option>
        ))}
        {key === 'idleMinutes' && !choices.idleMinutes.some((n) => n === value) && (
          <option disabled value={value}>
            {t('hostPrefs.minutes', { n: value })}
          </option>
        )}
      </select>
    )
  }
  return (
    <>
      {saving && <span role="status">{t('hostPrefs.saving')}</span>}
      {(Object.keys(hostGroups) as (keyof typeof hostGroups)[]).map((group) => {
        const keys = hostGroups[group].filter((k) => state.values[k] !== undefined)
        if (!keys.length) return null
        return (
          <section className="prefs-group" key={group}>
            <div className="prefs-title">
              <h3 className="settings-caption">{t(`hostPrefs.${group}`)}</h3>
            </div>
            <div className="prefs-list">
              {keys.map((k) => {
                const writable = state.writable.includes(k)
                if (k === 'visibleProviders') {
                  const visible = state.values.visibleProviders!
                  return (
                    <fieldset key={k} data-setting="host-visibleProviders" className="host-providers">
                      <legend>{t('hostPrefs.visibleProviders')}</legend>
                      {choices.defaultTasks.map((provider) => (
                        <label key={provider}>
                          <span>{t(`hostPrefs.${provider}`)}</span>
                          <input
                            type="checkbox"
                            checked={visible.includes(provider)}
                            disabled={
                              saving ||
                              !writable ||
                              provider === state.values.defaultTasks ||
                              (visible.length === 1 && visible.includes(provider))
                            }
                            onChange={(e) =>
                              void change({
                                visibleProviders: e.target.checked
                                  ? [...visible, provider]
                                  : visible.filter((v) => v !== provider),
                              })
                            }
                          />
                        </label>
                      ))}
                    </fieldset>
                  )
                }
                if (k === 'customPrefix')
                  return (
                    <form
                      data-setting="host-customPrefix"
                      key={k + state.values.customPrefix}
                      className="project-field"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void change({ customPrefix: String(new FormData(e.currentTarget).get('prefix')).trim() })
                      }}
                    >
                      <label>
                        <span>{t('hostPrefs.customPrefix')}</span>
                        <input
                          type="text"
                          name="prefix"
                          maxLength={128}
                          defaultValue={state.values.customPrefix}
                          disabled={saving || !writable || state.values.branchPrefix !== 'custom'}
                        />
                      </label>
                      <button disabled={saving || !writable || state.values.branchPrefix !== 'custom'} type="submit">
                        {t('file.save')}
                      </button>
                    </form>
                  )
                return (
                  <label key={k} data-setting={'host-' + k}>
                    <span>
                      {t(`hostPrefs.${k}`)}
                      {!writable && <small>{t('hostPrefs.readOnly')}</small>}
                    </span>
                    {control(k, state.values[k]!, saving || !writable)}
                  </label>
                )
              })}
            </div>
          </section>
        )
      })}
    </>
  )
}
