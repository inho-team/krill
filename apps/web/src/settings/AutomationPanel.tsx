import { AutomationForm } from './AutomationForm.js'
import { type AutomationOptions, type AutomationItem, type AutomationPage, type ToolChange } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { scheduleTime } from './automation-time.js'

type Change = Extract<ToolChange, { kind: `schedule${string}` }>
type Submit = (edit: Change) => Promise<AutomationPage>
export function AutomationShortcut() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  return (
    <section className="quick-editor" data-setting="showAutomationsButton">
      <label className="quick-check">
        <input
          type="checkbox"
          checked={settings.showAutomationsButton}
          onChange={(e) => void patch({ showAutomationsButton: e.target.checked })}
        />
        {t('settings.showAutomationsButton')}
      </label>
      <p>{t('settings.autoInfo')}</p>
    </section>
  )
}
type Screen =
  { edit: AutomationItem } | { options: AutomationOptions } | { history: NonNullable<AutomationPage['history']> }
export function AutomationPanel({
  page,
  submit,
  busy,
  refresh,
}: {
  page: AutomationPage
  submit: Submit
  busy: boolean
  refresh: ReactNode
}) {
  const { t, lang } = useI18n()
  const { settings } = usePitterSettings()
  const [screen, open] = useState<Screen>()
  const [pending, ask] = useState<{ edit: Change; name: string }>()
  const [query, search] = useState('')
  const [error, fail] = useState('')
  function back() {
    open(undefined)
    ask(undefined)
    fail('')
  }
  async function send(edit: Change) {
    fail('')
    try {
      const next = await submit(edit)
      if (next.invalidRule) {
        fail(t('settings.autoBad'))
        return
      }
      if (next.options) open({ options: next.options })
      else if (next.history) open({ history: next.history })
      else {
        back()
        search('')
      }
    } catch {
      fail(t('settings.autoFail'))
    }
  }
  const rows = page.items.filter((i) => (i.name + ' ' + i.agentId).toLowerCase().includes(query.trim().toLowerCase()))
  const history = screen && 'history' in screen ? screen.history : undefined
  const job = page.items.find((i) => i.id === history?.id)
  return (
    <section className="quick-editor automation-panel">
      {error && (
        <div
          role="alert"
          tabIndex={-1}
          ref={(el) => {
            el?.focus()
          }}
        >
          {error}
        </div>
      )}
      {screen && !('history' in screen) ? (
        <AutomationForm
          options={'options' in screen ? screen.options : undefined}
          item={'edit' in screen ? screen.edit : undefined}
          busy={busy}
          back={back}
          save={send}
        />
      ) : history && job ? (
        <fieldset disabled={busy}>
          <div className="cleanup-actions">
            <button onClick={back}>{t('settings.quickBack')}</button>
            <strong>
              {job.name} · {t('settings.autoHistory')}
            </strong>
          </div>
          {!history.runs.length && <p>{t('settings.autoEmpty')}</p>}
          <div className="prefs-list">
            {history.runs.map((run) => (
              <div key={run.id} className="quick-row tool-row">
                <div>
                  <strong>{t(`settings.autoRun.${run.status}`)}</strong> · {t(`settings.autoRun.${run.trigger}`)}
                  {run.waiting && ' · ' + t(`settings.autoRun.${run.waiting.on}`)}
                  <small>
                    {scheduleTime(run.scheduledFor, job.timezone, lang)} {run.workspaceDisplayName}
                  </small>
                </div>
              </div>
            ))}
          </div>
          {history.nextCursor && (
            <div className="cleanup-actions">
              <button
                onClick={() =>
                  void send({ kind: 'scheduleRuns', id: job.id, updatedAt: job.updatedAt, cursor: history.nextCursor! })
                }
              >
                {t('settings.autoMore')}
              </button>
            </div>
          )}
        </fieldset>
      ) : (
        <fieldset disabled={busy}>
          <div className="cleanup-actions">
            <input
              type="search"
              value={query}
              aria-label={t('settings.toolSearch')}
              placeholder={t('settings.toolSearch')}
              disabled={!!pending}
              onChange={(e) => search(e.target.value)}
            />
            {refresh}
            <button disabled={!!pending} onClick={() => void send({ kind: 'scheduleNew' })}>
              {t('settings.autoCreate')}
            </button>
          </div>
          {!rows.length && <p>{t(page.items.length ? 'settings.autoNoMatch' : 'settings.toolEmpty')}</p>}
          <div className="prefs-list">
            {rows.map((i) => {
              const ref = { id: i.id, updatedAt: i.updatedAt }
              const action = t(i.enabled ? 'settings.toolPause' : 'settings.toolResume')
              return (
                <div className="quick-row tool-row" key={i.id}>
                  <div>
                    <strong>{i.name}</strong>
                    <small>
                      {i.agentId} · {t(i.enabled ? 'settings.toolActive' : 'settings.toolInactive')}
                      {i.enabled &&
                        i.nextRunAt != null &&
                        ' · ' + t('settings.toolNext') + ' ' + scheduleTime(i.nextRunAt, i.timezone, lang)}
                    </small>
                    {!i.timing && !i.locked && <small>{t('settings.autoOther')}</small>}
                  </div>
                  {i.locked ? (
                    <small>{t('settings.toolLocked')}</small>
                  ) : pending && 'id' in pending.edit && pending.edit.id === i.id ? (
                    <div className="cleanup-actions" role="alert">
                      <strong>{pending.name}</strong>
                      {t(
                        pending.edit.kind === 'scheduleDelete'
                          ? 'settings.autoDeleteWarn'
                          : i.enabled
                            ? 'settings.toolConfirm'
                            : 'settings.autoWarn',
                      )}
                      <button autoFocus onClick={() => ask(undefined)}>
                        {t('settings.quickCancel')}
                      </button>
                      <button onClick={() => void send(pending.edit)}>{t('settings.toolApply')}</button>
                    </div>
                  ) : (
                    <div className="cleanup-actions">
                      <button disabled={!!pending} onClick={() => void send({ kind: 'scheduleRuns', ...ref })}>
                        {t('settings.autoHistory')}
                      </button>
                      {i.timing && (
                        <button disabled={!!pending} onClick={() => open({ edit: i })}>
                          {t('settings.quickEdit')}
                        </button>
                      )}
                      <button
                        disabled={!!pending}
                        onClick={() => ask({ name: action, edit: { kind: 'schedule', ...ref, enabled: !i.enabled } })}
                      >
                        {action}
                      </button>
                      {i.timing && !i.enabled && (
                        <button
                          disabled={!!pending}
                          onClick={() => {
                            const edit = { kind: 'scheduleDelete' as const, ...ref }
                            if (settings.skipDeleteAutomationConfirm) void send(edit)
                            else ask({ name: t('settings.autoDelete'), edit })
                          }}
                        >
                          {t('settings.autoDelete')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </fieldset>
      )}
    </section>
  )
}
