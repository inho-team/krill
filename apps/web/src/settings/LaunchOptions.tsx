import { Select } from '../theme/pick.js'
import { usePitterSettings } from './SettingsProvider.js'
import { LaunchAdvanced } from './LaunchAdvanced.js'
import { LaunchEdit, type LaunchState } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import type { PitterClient } from '../api/client.js'

export function LaunchOptions({
  client,
  id,
  initialAgent = 'codex',
}: {
  initialAgent?: string | undefined
  client: PitterClient['settings']
  id: string
}) {
  const { t } = useI18n()
  const { settings, patch, loaded } = usePitterSettings()
  const [state, set] = useState<LaunchState>()
  const [agent, pick] = useState(initialAgent)
  const [writing, busy] = useState(false)
  const [reading, loading] = useState(false)
  const [unavailable, report] = useState(false)
  const saving = writing || reading
  const [error, fail] = useState('')
  const [revision, refresh] = useState(0)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    client
      .launch(id, agent)
      .then(
        (s) => live && set(s),
        (e) => live && fail(String(e)),
      )
      .finally(() => {
        if (live) loading(false)
      })
    return () => {
      live = false
    }
  }, [id, client, attempt, agent])
  async function change(input: unknown) {
    const parsed = LaunchEdit.safeParse(input)
    if (!parsed.success) {
      fail(t('settings.invalidModel'))
      return
    }
    busy(true)
    try {
      const updated = await client.changeLaunch(id, parsed.data)
      set(
        parsed.data.kind === 'availability' || parsed.data.kind === 'default'
          ? await client.launch(id, agent)
          : updated,
      )
      refresh((n) => n + 1)
    } catch (e) {
      fail(String(e))
    } finally {
      busy(false)
    }
  }
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button
          onClick={() => {
            fail('')
            set(undefined)
            retry((n) => n + 1)
          }}
        >
          {t('compare.retry')}
        </button>
      </div>
    )
  if (!state) return <p role="status">{t('hostPrefs.loading')}</p>
  const selected = state.agents.find((a) => a.id === agent)
  const menu = selected?.menu
  async function listModels() {
    loading(true)
    report(false)
    try {
      const result = await client.launch(id, agent, true)
      report(result.agents.find((a) => a.id === agent)?.menu?.source !== 'device')
      set(result)
    } catch (e) {
      fail(String(e))
    } finally {
      loading(false)
    }
  }
  const launchDefaults = () => (
    <>
      <div className="prefs-list">
        <label data-setting="agentDefaultSurface">
          <span>
            {t('settings.agentDefaultSurface')}
            <small>{t('settings.surfaceHint')}</small>
          </span>
          <Select
            compact
            aria-label={t('settings.agentDefaultSurface')}
            disabled={!loaded}
            value={settings.agentDefaultSurface}
            onChange={(v) => void patch({ agentDefaultSurface: v === 'chat' ? 'chat' : 'terminal' })}
            options={[
              { value: 'chat', label: t('hostPrefs.chat') },
              { value: 'terminal', label: t('hostPrefs.terminal') },
            ]}
          />
        </label>
        <label>
          <span>{t('settings.defaultAgent')}</span>
          <Select
            compact
            aria-label={t('settings.defaultAgent')}
            disabled={saving}
            value={state.defaultAgent ?? ''}
            onChange={(v) => void change({ kind: 'default', agent: v || null })}
            options={[
              { value: '', label: t('settings.firstAgent') },
              { value: 'blank', label: t('settings.noAgent') },
              ...state.agents
                .filter((a) => a.enabled || a.id === state.defaultAgent)
                .map((a) => ({ value: a.id, label: a.name })),
              ...(state.defaultAgent &&
              state.defaultAgent !== 'blank' &&
              !state.agents.some((a) => a.id === state.defaultAgent)
                ? [{ value: state.defaultAgent, label: state.defaultAgent, disabled: true }]
                : []),
            ]}
          />
        </label>
      </div>
    </>
  )
  const agentOptions = () => (
    <>
      <div className="prefs-list">
        <label>
          <span>{t('settings.agentPicker')}</span>
          <Select
            compact
            aria-label={t('settings.agentPicker')}
            disabled={saving}
            value={agent}
            onChange={(v) => {
              loading(true)
              report(false)
              pick(v)
            }}
            options={state.agents.map((a) => ({ value: a.id, label: a.name }))}
          />
        </label>
        {selected && (
          <>
            <label>
              <span>
                {t('settings.agentEnabled')}
                {state.defaultAgent === agent && <small>{t('settings.changeDefault')}</small>}
              </span>
              <input
                type="checkbox"
                disabled={saving || state.defaultAgent === agent}
                checked={selected.enabled}
                onChange={(e) => void change({ kind: 'availability', agent, enabled: e.target.checked })}
              />
            </label>
            <label data-setting="nativeChatProviders">
              <span>
                {t('settings.nativeChatProviders')}
                <small>{selected.name}</small>
              </span>
              <Select
                compact
                aria-label={t('settings.nativeChatProviders')}
                disabled={saving || !loaded}
                value={
                  settings.nativeChatProviders[agent] === undefined
                    ? 'default'
                    : settings.nativeChatProviders[agent]
                      ? 'chat'
                      : 'terminal'
                }
                onChange={(v) => {
                  const next = { ...settings.nativeChatProviders }
                  if (v === 'default') delete next[agent]
                  else next[agent] = v === 'chat'
                  void patch({ nativeChatProviders: next })
                }}
                options={[
                  {
                    value: 'default',
                    label: `${t('settings.default')} (${t(`hostPrefs.${settings.agentDefaultSurface}`)})`,
                  },
                  { value: 'chat', label: t('hostPrefs.chat') },
                  { value: 'terminal', label: t('hostPrefs.terminal') },
                ]}
              />
            </label>
            {state.canChoose && menu && (
              <>
                <div className="project-field launch-model">
                  <label>
                    <span>
                      {t('settings.modelList')}
                      <small>
                        {t(
                          menu.source === 'device'
                            ? 'settings.deviceModels'
                            : menu.models.length
                              ? 'settings.builtinModels'
                              : 'settings.noModels',
                        )}
                      </small>
                    </span>
                    <Select
                      compact
                      aria-label={t('settings.modelList')}
                      disabled={saving}
                      value={selected.model ?? ''}
                      onChange={(v) => void change({ kind: 'model', agent, model: v || null })}
                      options={[
                        { value: '', label: t('projectValue.default') },
                        ...menu.models.map((m) => ({ value: m.id, label: m.label })),
                        ...(selected.model && !menu.models.some((m) => m.id === selected.model)
                          ? [{ value: selected.model, label: selected.model }]
                          : []),
                      ]}
                    />
                  </label>
                  <button disabled={saving} onClick={() => void listModels()}>
                    {t(reading ? 'hostPrefs.loading' : 'settings.refreshModels')}
                  </button>
                </div>
                {unavailable && (
                  <p role="status" className="model-notice">
                    {t('settings.modelUnavailable')}
                  </p>
                )}
                <form
                  key={agent + selected.model}
                  className="project-field"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void change({
                      kind: 'model',
                      agent,
                      model: String(new FormData(e.currentTarget).get('model')).trim() || null,
                    })
                  }}
                >
                  <label>
                    <span>{t('settings.agentModel')}</span>
                    <input
                      name="model"
                      type="text"
                      maxLength={128}
                      disabled={saving}
                      placeholder={t('projectValue.default')}
                      defaultValue={selected.model ?? ''}
                    />
                  </label>
                  <button type="submit" disabled={saving}>
                    {t('file.save')}
                  </button>
                </form>
                {menu.options.map(({ key, current, choices, route }) => {
                  const label = t(key === 'effort' ? 'settings.agentEffort' : `settings.model.${key}`)
                  return (
                    <label key={key}>
                      <span>
                        {label}
                        {route && <small>{t(`settings.model.${route}`)}</small>}
                      </span>
                      <Select
                        compact
                        aria-label={label}
                        disabled={saving}
                        value={current ?? ''}
                        onChange={(v) => {
                          const value = v || null
                          void change(
                            key === 'effort'
                              ? { kind: 'effort', agent, effort: value }
                              : { kind: 'option', agent, key, value },
                          )
                        }}
                        options={[
                          { value: '', label: t('projectValue.default') },
                          ...choices.map((c) => ({
                            value: c.value,
                            label:
                              c.value === 'true'
                                ? t('settings.model.true')
                                : c.value === 'false'
                                  ? t('settings.model.false')
                                  : c.label,
                          })),
                          ...(current && !choices.some((c) => c.value === current)
                            ? [{ value: current, label: current, disabled: true }]
                            : []),
                        ]}
                      />
                    </label>
                  )
                })}
              </>
            )}
          </>
        )}
      </div>
    </>
  )
  return (
    <>
      {launchDefaults()}
      {agentOptions()}
      {selected && (
        <LaunchAdvanced
          key={JSON.stringify([id, agent, revision])}
          client={client}
          id={id}
          agent={agent}
          name={selected.name}
          saving={saving}
          busy={busy}
          reload={() => {
            loading(true)
            report(false)
            retry((n) => n + 1)
          }}
        />
      )}
      {writing && <span role="status">{t('hostPrefs.saving')}</span>}
    </>
  )
}
