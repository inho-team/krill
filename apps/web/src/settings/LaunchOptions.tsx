import { LaunchAdvanced } from './LaunchAdvanced.js'
import { LaunchEdit, type LaunchState } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import type { PitterClient } from '../api/client.js'

export function LaunchOptions({ client, id }: { client: PitterClient['settings']; id: string }) {
  const { t } = useI18n()
  const [state, set] = useState<LaunchState>()
  const [agent, pick] = useState('codex')
  const [saving, busy] = useState(false)
  const [error, fail] = useState('')
  const [revision, refresh] = useState(0)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    client.launch(id).then(
      (s) => live && set(s),
      (e) => live && fail(String(e)),
    )
    return () => {
      live = false
    }
  }, [id, client, attempt])
  async function change(input: unknown) {
    const parsed = LaunchEdit.safeParse(input)
    if (!parsed.success) {
      fail(t('settings.invalidModel'))
      return
    }
    busy(true)
    try {
      set(await client.changeLaunch(id, parsed.data))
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
  const levels = ['low', 'medium', 'high', 'xhigh', 'max', ...(agent === 'codex' ? ['ultra', 'persistent'] : [])]
  return (
    <>
      <div className="prefs-list">
        <label>
          <span>{t('settings.defaultAgent')}</span>
          <select
            value={state.defaultAgent ?? ''}
            disabled={saving}
            onChange={(e) => void change({ kind: 'default', agent: e.target.value || null })}
          >
            <option value="">{t('settings.firstAgent')}</option>
            <option value="blank">{t('settings.noAgent')}</option>
            {state.agents
              .filter((a) => a.enabled || a.id === state.defaultAgent)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            {state.defaultAgent &&
              state.defaultAgent !== 'blank' &&
              !state.agents.some((a) => a.id === state.defaultAgent) && (
                <option disabled value={state.defaultAgent}>
                  {state.defaultAgent}
                </option>
              )}
          </select>
        </label>
      </div>
      <div className="prefs-list">
        <label>
          <span>{t('settings.agentPicker')}</span>
          <select value={agent} disabled={saving} onChange={(e) => pick(e.target.value)}>
            {state.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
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
            {state.canChoose && (agent === 'codex' || agent === 'claude') && (
              <>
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
                <label>
                  <span>{t('settings.agentEffort')}</span>
                  <select
                    value={selected.effort ?? ''}
                    disabled={saving}
                    onChange={(e) => void change({ kind: 'effort', agent, effort: e.target.value || null })}
                  >
                    <option value="">{t('projectValue.default')}</option>
                    {levels.map((level) => (
                      <option key={level} value={level}>
                        {level}
                      </option>
                    ))}
                    {selected.effort && !levels.includes(selected.effort) && (
                      <option disabled value={selected.effort}>
                        {selected.effort}
                      </option>
                    )}
                  </select>
                </label>
              </>
            )}
          </>
        )}
      </div>
      {selected && (
        <LaunchAdvanced
          key={JSON.stringify([id, agent, revision])}
          client={client}
          id={id}
          agent={agent}
          name={selected.name}
          saving={saving}
          busy={busy}
          reload={() => retry((n) => n + 1)}
        />
      )}
      {saving && <span role="status">{t('hostPrefs.saving')}</span>}
    </>
  )
}
