import { useState } from 'react'
import { HookFields, type HookState, type ProjectPreferences } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export function ProjectHooks({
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
  const [state, setState] = useState<HookState>()
  const [draft, edit] = useState<HookFields>()
  const [pending, wait] = useState(false)
  const [confirmed, confirm] = useState(false)
  const [message, report] = useState<'hookFailed' | 'hookSaved' | 'hookReadFailed'>()
  const changed =
    state &&
    draft &&
    Object.keys(draft).some((k) => draft[k as keyof HookFields] !== state.fields[k as keyof HookFields])
  function reset() {
    confirm(false)
    report(undefined)
  }
  function change(patch: Partial<HookFields>) {
    reset()
    edit((prev) => prev && { ...prev, ...patch })
  }
  async function sync(save: boolean) {
    if (pending || busy) return
    if (save && (!confirmed || !state || !draft || !changed)) return
    wait(true)
    reset()
    try {
      const next =
        save && state && draft
          ? await client.changeHooks(host, { id: project.id, revision: state.revision, confirmed: true, fields: draft })
          : await client.projectHooks(host, project.id)
      setState(save && state?.sharedFile !== undefined ? { ...next, sharedFile: state.sharedFile } : next)
      edit(next.fields)
      if (save) report('hookSaved')
    } catch {
      report(save ? 'hookFailed' : 'hookReadFailed')
    } finally {
      wait(false)
    }
  }
  const fields = ['setupRunPolicy', 'commandSourcePolicy'] as const
  return (
    <section className="quick-editor hook-editor" data-setting="projectHooks" aria-label={t('settings.projectHooks')}>
      <h3 className="settings-caption">{t('settings.projectHooks')}</h3>
      <fieldset disabled={busy || pending}>
        <small>{t('settings.hookPrivacy')}</small>
        {state && draft ? (
          <>
            <span>
              {t(
                state.sharedFile === undefined
                  ? 'settings.hookUnknown'
                  : state.sharedFile
                    ? 'settings.hookShared'
                    : 'settings.hookMissing',
              )}
            </span>
            {fields.map((k) => (
              <label key={k} data-setting={k}>
                <span>{t(`settings.${k}`)}</span>
                <select
                  aria-label={t(`settings.${k}`)}
                  value={draft[k]}
                  onChange={(e) => change({ [k]: e.target.value })}
                >
                  {HookFields.shape[k].options.map((v) => (
                    <option key={v} value={v}>
                      {t(`hook.${v}`)}
                    </option>
                  ))}
                </select>
                {k === 'commandSourcePolicy' && <small>{t('settings.hookSourceHint')}</small>}
              </label>
            ))}
            {(['setup', 'archive'] as const).map((k) => (
              <label key={k} data-setting={k === 'setup' ? 'hookSetup' : 'hookArchive'}>
                <span>{t(k === 'setup' ? 'settings.hookSetup' : 'settings.hookArchive')}</span>
                <textarea
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  rows={3}
                  maxLength={65536}
                  value={draft[k]}
                  onChange={(e) => change({ [k]: e.target.value })}
                />
              </label>
            ))}
            {draft.commandSourcePolicy === 'shared-only' && (draft.setup.trim() || draft.archive.trim()) && (
              <small>{t('settings.hookIgnored')}</small>
            )}
            <label className="quick-check">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={!changed}
                onChange={(e) => confirm(e.target.checked)}
              />
              {t('settings.hookConfirm', { name: project.values.displayName })}
            </label>
            <div className="cleanup-actions">
              <button
                disabled={!changed || !confirmed || !HookFields.safeParse(draft).success}
                onClick={() => void sync(true)}
              >
                {t('settings.hookSave')}
              </button>
              <button onClick={() => void sync(false)}>{t('settings.reloadAction')}</button>
              <button
                disabled={!!changed}
                onClick={() => {
                  setState(undefined)
                  edit(undefined)
                  reset()
                }}
              >
                {t('settings.hookHide')}
              </button>
            </div>
          </>
        ) : (
          <div className="cleanup-actions">
            <button onClick={() => void sync(false)}>{t('settings.hookLoad')}</button>
          </div>
        )}
        {pending && <span role="status">{t('hostPrefs.loading')}</span>}
        {message && <span role={message === 'hookSaved' ? 'status' : 'alert'}>{t(`settings.${message}`)}</span>}
      </fieldset>
    </section>
  )
}
