import { LaunchDetailEdit, LaunchPermission, type LaunchDetails } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

type Props = {
  client: PitterClient['settings']
  id: string
  agent: string
  name: string
  saving: boolean
  busy: (v: boolean) => void
  reload: () => void
}
export function LaunchAdvanced({ client, id, agent, name, saving, busy, reload }: Props) {
  const { t } = useI18n()
  const [state, set] = useState<LaunchDetails>()
  const [error, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const [notice, show] = useState('')
  useEffect(() => {
    let live = true
    client.launchDetails(id, agent).then(
      (v) => live && set(v),
      () => live && fail(true),
    )
    return () => {
      live = false
    }
  }, [client, id, agent, attempt])
  if (error)
    return (
      <div role="alert">
        {t('settings.launchFailed')}{' '}
        <button
          onClick={() => {
            set(undefined)
            fail(false)
            retry((v) => v + 1)
            reload()
          }}
        >
          {t('compare.retry')}
        </button>
      </div>
    )
  if (!state) return <p role="status">{t('hostPrefs.loading')}</p>
  const { revision, permissions, variables } = state
  const mode = (v: LaunchPermission | 'default') => t(`settings.perm.${v}`)
  async function change(input: Record<string, unknown>, label: string, form?: HTMLFormElement) {
    const parsed = LaunchDetailEdit.safeParse({ ...input, agent, revision, confirmed: true })
    show('')
    if (!parsed.success) {
      show(t('settings.invalidLaunch'))
      return
    }
    if (!window.confirm(t('settings.confirmLaunch', { label }))) return
    busy(true)
    try {
      const result = await client.changeLaunchDetails(id, parsed.data)
      form?.reset()
      set(result)
      show(t('settings.launchSaved'))
    } catch {
      fail(true)
    } finally {
      busy(false)
      reload()
    }
  }
  return (
    <div className="cleanup-form launch-details">
      {permissions && (
        <div className="prefs-list">
          {(['defaultPermission', 'agentPermission'] as const).map((kind) => {
            const global = kind === 'defaultPermission'
            const label = t(`settings.${kind}`)
            const choices = global ? LaunchPermission.options : permissions.supported
            return (
              <label key={kind} data-setting={kind}>
                <span>{label}</span>
                <select
                  aria-label={label}
                  disabled={saving}
                  value={global ? permissions.base : permissions.override}
                  onChange={(e) => {
                    const choice = e.target.value as LaunchPermission | 'default'
                    void change(
                      { kind, choice },
                      [global ? label : name, mode(choice === 'default' ? permissions.base : choice)].join(' · '),
                    )
                  }}
                >
                  {!global && (
                    <option value="default">
                      {mode('default')} ({mode(permissions.base)})
                    </option>
                  )}
                  {choices.map((v) => (
                    <option key={v} value={v}>
                      {mode(v)}
                    </option>
                  ))}
                </select>
              </label>
            )
          })}
        </div>
      )}
      {(state.command !== undefined || state.arguments !== undefined || variables) && <p>{t('settings.launchHint')}</p>}
      <div className="prefs-list">
        {(['command', 'arguments'] as const).map((kind) => {
          if (state[kind] === undefined) return null
          const label = t(`settings.${kind}`)
          return (
            <form
              key={kind}
              className="project-field"
              onSubmit={(e) => {
                e.preventDefault()
                const value = String(new FormData(e.currentTarget).get('value')).trim()
                if (value) void change({ kind, value }, name + ' · ' + label, e.currentTarget)
                else show(t('settings.invalidLaunch'))
              }}
            >
              <label>
                <span>
                  {label}
                  <small>{t(state[kind] ? 'settings.launchCustom' : 'settings.launchEmpty')}</small>
                </span>
                <input
                  aria-label={label}
                  required
                  disabled={saving}
                  type="password"
                  autoComplete="new-password"
                  name="value"
                  maxLength={8192}
                />
              </label>
              <button disabled={saving}>{t('settings.applyLaunch')}</button>
              {state[kind] && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={(e) =>
                    void change(
                      { kind, value: '' },
                      name + ' · ' + label + ' · ' + t('settings.clearLaunch'),
                      e.currentTarget.form!,
                    )
                  }
                >
                  {t('settings.clearLaunch')}
                </button>
              )}
            </form>
          )
        })}
      </div>
      {variables && (
        <>
          <h3>{t('settings.variables')}</h3>
          <div className="prefs-list">
            {variables.map((v) => (
              <div key={v} className="project-field">
                <code>{v}</code>
                <button
                  disabled={saving}
                  onClick={() =>
                    void change({ kind: 'removeVariable', name: v }, name + ' · ' + v + ' · ' + t('queue.remove'))
                  }
                >
                  {t('queue.remove')}
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                const key = String(data.get('key')).trim()
                void change(
                  { kind: 'setVariable', name: key, value: data.get('value') },
                  name +
                    ' · ' +
                    key +
                    ' · ' +
                    t(variables.includes(key) ? 'settings.replaceLaunch' : 'settings.applyLaunch'),
                  e.currentTarget,
                )
              }}
            >
              <div className="project-field">
                <label>
                  <span>{t('settings.variableName')}</span>
                  <input type="text" name="key" required disabled={saving} maxLength={256} autoComplete="off" />
                </label>
              </div>
              <div className="project-field">
                <label>
                  <span>{t('settings.variableValue')}</span>
                  <input type="password" autoComplete="new-password" name="value" disabled={saving} maxLength={8192} />
                </label>
                <button disabled={saving}>{t('settings.setVariable')}</button>
              </div>
            </form>
          </div>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  )
}
