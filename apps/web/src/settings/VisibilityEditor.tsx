import { Select } from '../theme/pick.js'
import { useState } from 'react'
import { VisibilityFields, type VisibilityState } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export function VisibilityEditor({
  host,
  project,
  client,
  busy,
}: {
  host: string
  project: string | undefined
  client: PitterClient['settings']
  busy: boolean
}) {
  const { t } = useI18n()
  const [state, set] = useState<VisibilityState>()
  const [draft, edit] = useState<VisibilityFields>()
  const [local, scope] = useState(false)
  const [pending, wait] = useState(false)
  const [message, report] = useState<'rulesSaved' | 'rulesFailed'>()
  const changed = JSON.stringify(state?.fields) !== JSON.stringify(draft)
  const valid = VisibilityFields.safeParse(draft).success
  async function sync(isProject: boolean, save = false) {
    if (pending || busy) return
    wait(true)
    report(undefined)
    try {
      const id = isProject ? project : undefined
      const result =
        save && state && draft
          ? await client.changeVisibility(host, { ...(id ? { id } : {}), revision: state.revision, fields: draft })
          : await client.visibility(host, id)
      set(result)
      edit(result.fields)
      scope(isProject)
      if (save) report('rulesSaved')
    } catch {
      report('rulesFailed')
    } finally {
      wait(false)
    }
  }
  function patch(p: Partial<VisibilityFields>) {
    report(undefined)
    if (draft) edit({ ...draft, ...p })
  }
  function menu(group: 'builtIn' | 'custom', id: string, label: string) {
    if (!state || !draft) return null
    const values: VisibilityFields['custom'] = draft[group]
    const defaults: VisibilityFields['custom'] = state.defaults[group]
    const fallback = (group === 'builtIn' ? state.agent : undefined) ?? defaults[id] ?? 'hide'
    return (
      <label key={id}>
        <span>{label}</span>
        <Select
          compact
          aria-label={label}
          value={values[id] ?? ''}
          onChange={(v) => {
            const next = { ...values }
            if (v) next[id] = v === 'show' ? 'show' : 'hide'
            else delete next[id]
            patch({ [group]: next })
          }}
          options={[
            { value: '', label: `${t('projectValue.default')} (${t(`projectValue.${fallback}`)})` },
            { value: 'show', label: t('projectValue.show') },
            { value: 'hide', label: t('projectValue.hide') },
          ]}
        />
      </label>
    )
  }
  return (
    <section
      className="quick-editor hook-editor visibility-editor"
      data-setting="visibilityRules"
      aria-label={t('settings.visibilityRules')}
    >
      <h3 className="settings-caption">{t('settings.visibilityRules')}</h3>
      <fieldset disabled={busy || pending}>
        <small>{t('settings.rulesHint')}</small>
        <div className="rules-buttons">
          {[false, true].map(
            (p) =>
              (!p || project) && (
                <button
                  key={String(p)}
                  disabled={changed}
                  aria-pressed={!!state && local === p}
                  onClick={() => void sync(p)}
                >
                  {t(p ? 'settings.projectRules' : 'settings.deviceRules')}
                </button>
              ),
          )}
        </div>
        {draft && state && (
          <>
            {menu('builtIn', 'claude', 'Claude · .claude/worktrees')}
            {menu('builtIn', 'gsd', 'GSD · .gsd-workspaces')}
            {state.defaults.sources.map((s) => menu('custom', s.id, s.rootPath))}
            {draft.sources.map(({ id, rootPath }, i) => (
              <div key={id} className="rule-path">
                <label>
                  {t('settings.rulePath')} {i + 1}
                  <input
                    value={rootPath}
                    placeholder="/work/trees"
                    onChange={(e) =>
                      patch({ sources: draft.sources.map((s) => (s.id === id ? { id, rootPath: e.target.value } : s)) })
                    }
                  />
                </label>
                {menu('custom', id, t('settings.ruleMode') + ' ' + (i + 1))}
                <button
                  onClick={() => {
                    const custom = { ...draft.custom }
                    delete custom[id]
                    patch({ custom, sources: draft.sources.filter((s) => s.id !== id) })
                  }}
                >
                  {t('settings.dropRule')}
                </button>
              </div>
            ))}
            <div className="rules-buttons">
              <button
                disabled={draft.sources.length + state.defaults.sources.length >= 32}
                onClick={() => patch({ sources: [...draft.sources, { id: crypto.randomUUID(), rootPath: '' }] })}
              >
                {t('settings.addRule')}
              </button>
              <button disabled={!changed || !valid} onClick={() => void sync(local, true)}>
                {t('settings.saveRules')}
              </button>
              {changed && <button onClick={() => void sync(local)}>{t('settings.reloadAction')}</button>}
            </div>
            {!valid && <small>{t('settings.ruleInvalid')}</small>}
          </>
        )}
        {message && <span role={message === 'rulesSaved' ? 'status' : 'alert'}>{t(`settings.${message}`)}</span>}
      </fieldset>
    </section>
  )
}
