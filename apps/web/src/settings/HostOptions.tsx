import { terminalPaletteNames, ShellVariableName } from '@pitter/protocol'
import type {
  HostPreference,
  HostPreferenceChange,
  HostPreferences,
  HostPreferenceState,
  HostSummary,
} from '@pitter/protocol'
import { useEffect, useState, useRef } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { hostGroups } from './preference-groups.js'

type Client = PitterClient['settings']
export function DevicePicker({
  hosts,
  id,
  setSelected,
  scope,
  children,
}: {
  hosts: HostSummary[]
  id: string | undefined
  setSelected(id: string): void
  scope?: string
  children: (id: string) => React.ReactNode
}) {
  const { t } = useI18n()
  const connected = hosts.filter((h) => h.state === 'connected')
  if (!connected.length) return <p role="status">{t('hostPrefs.unavailable')}</p>
  return (
    <>
      <div className={scope ? 'prefs-list' : 'prefs-list host-picker'}>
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
      <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>{scope ?? t('hostPrefs.scope')}</span>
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
  async function change(patch: HostPreferenceChange) {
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
            if (checked && key === 'inheritShell' && !window.confirm(t('hostPrefs.shellConfirm'))) return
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
                const textSetting = (k: 'customPrefix' | 'workspaceDir' | 'minimaxGroup' | 'minimaxModels') => {
                  const writable = state.writable.includes(k)
                  return (
                    <form
                      data-setting={'host-' + k}
                      key={k + state.values[k]}
                      className="project-field"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void change({ [k]: String(new FormData(e.currentTarget).get('prefix')).trim() })
                      }}
                    >
                      <label>
                        <span>
                          {t(`hostPrefs.${k}`)}
                          {k === 'minimaxGroup' && <small>{t('hostPrefs.minimaxGroupHint')}</small>}
                          {k === 'minimaxModels' && <small>{t('hostPrefs.minimaxModelsHint')}</small>}
                          {k === 'workspaceDir' && <small>{t('settings.workspaceHint')}</small>}
                        </span>
                        <input
                          type="text"
                          name="prefix"
                          maxLength={k === 'workspaceDir' || k === 'minimaxModels' ? 4096 : 128}
                          autoComplete="off"
                          spellCheck={false}
                          defaultValue={state.values[k]}
                          disabled={
                            saving || !writable || (k === 'customPrefix' && state.values.branchPrefix !== 'custom')
                          }
                        />
                      </label>
                      <button
                        disabled={
                          saving || !writable || (k === 'customPrefix' && state.values.branchPrefix !== 'custom')
                        }
                        type="submit"
                      >
                        {k === 'workspaceDir' ? t('settings.savePath') : t('file.save')}
                      </button>
                    </form>
                  )
                }
                const writable = state.writable.includes(k)
                if (k === 'reviewBots')
                  return (
                    <ReviewBots
                      key={k}
                      names={state.values.reviewBots!}
                      disabled={saving || !writable}
                      update={(author, isBot) => change({ reviewBots: { author, isBot } })}
                    />
                  )
                if (k === 'shellNames') {
                  if (state.values.inheritShell !== false) return null
                  return (
                    <ShellNames
                      key={k}
                      names={state.values.shellNames!}
                      disabled={saving || !writable}
                      onChange={(shellNames) => change({ shellNames })}
                    />
                  )
                }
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
                if (k === 'customPrefix' || k === 'workspaceDir' || k === 'minimaxGroup' || k === 'minimaxModels')
                  return textSetting(k)
                return (
                  <label key={k} data-setting={'host-' + k}>
                    <span>
                      {t(`hostPrefs.${k}`)}
                      {k === 'inheritShell' && <small>{t('hostPrefs.shellHint')}</small>}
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

function ShellNames({
  names,
  disabled,
  onChange,
}: {
  names: string[]
  disabled: boolean
  onChange: (names: string[]) => Promise<void>
}) {
  const { t } = useI18n()
  const [draft, edit] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const name = draft.trim()
  const hint = names.includes(name)
    ? t('hostPrefs.shellDuplicate')
    : name && !ShellVariableName.safeParse(name).success
      ? t('hostPrefs.shellInvalid')
      : ''
  async function update(next: string[]) {
    await onChange(next)
    edit('')
    field.current?.focus()
  }
  return (
    <div className="shell-names" data-setting="host-shellNames">
      <form
        className="project-field"
        onSubmit={(e) => {
          e.preventDefault()
          if (!disabled && name && !hint && window.confirm(t('hostPrefs.shellAddConfirm', { name })))
            void update([...names, name])
        }}
      >
        <label>
          <span>{t('hostPrefs.shellNames')}</span>
          <input
            ref={field}
            type="text"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={disabled}
            value={draft}
            onChange={(e) => edit(e.target.value)}
            placeholder="MY_VAR"
          />
        </label>
        <button disabled={disabled || !name || !!hint}>{t('hostPrefs.shellAdd')}</button>
      </form>
      {hint && <small role="status">{hint}</small>}
      {!names.length ? (
        <small>{t('hostPrefs.shellEmpty')}</small>
      ) : (
        <ul>
          {names.map((n) => (
            <li key={n}>
              <code>{n}</code>
              <button
                type="button"
                disabled={disabled}
                aria-label={t('attach.remove', { name: n })}
                onClick={() => void update(names.filter((x) => x !== n))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ReviewBots({
  names,
  disabled,
  update,
}: {
  names: string[]
  disabled: boolean
  update: (author: string, isBot: boolean) => Promise<void>
}) {
  const { t } = useI18n()
  const [draft, edit] = useState('')
  const author = draft.trim().toLowerCase()
  const hint =
    names.length >= 500
      ? t('hostPrefs.botLimit')
      : names.includes(author)
        ? t('hostPrefs.botDuplicate')
        : /\s/.test(author)
          ? t('hostPrefs.botSpace')
          : ''
  return (
    <div className="shell-names" data-setting="host-reviewBots">
      <form
        className="project-field"
        onSubmit={(e) => {
          e.preventDefault()
          if (!disabled && author && !hint) void update(author, true).then(() => edit(''))
        }}
      >
        <label>
          <span>
            {t('hostPrefs.reviewBots')}
            <small>{t('hostPrefs.botHint')}</small>
          </span>
          <input
            value={draft}
            disabled={disabled}
            onChange={(e) => edit(e.target.value)}
            maxLength={255}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button disabled={disabled || !author || !!hint}>{t('hostPrefs.shellAdd')}</button>
      </form>
      {hint && <small role="status">{hint}</small>}
      {names.length > 0 && (
        <ul>
          {names.map((name) => (
            <li key={name}>
              <code>{name}</code>
              <button
                type="button"
                aria-label={t('attach.remove', { name })}
                disabled={disabled}
                onClick={() => void update(name, false)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
