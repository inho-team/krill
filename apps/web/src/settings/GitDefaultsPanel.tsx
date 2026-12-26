import { Select } from '../theme/pick.js'
import { isLaunchAction, projectActions, type GitDefaults, type GitDefaultsQuery } from '@pitter/protocol'
import { useState, useEffect } from 'react'
import { useI18n } from '../i18n/index.js'
import type { PitterClient } from '../api/client.js'

const actions = projectActions.filter(isLaunchAction)
export function GitDefaultsPanel({
  id,
  client,
  open,
}: {
  id: string
  client: PitterClient['settings']
  open: () => void
}) {
  const { t } = useI18n()
  const [action, select] = useState<GitDefaultsQuery['action']>()
  const [data, set] = useState<GitDefaults>()
  const [error, fail] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    client.gitDefaults(id, action ? { action } : {}).then(
      (result) => {
        if (live) set(result)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [client, id, action, attempt])
  const fields = data?.fields
  return (
    <div className="quick-editor" data-setting="gitDefaults">
      <fieldset>
        <strong>{t('settings.gitDefaults')}</strong>
        <small>{t('settings.gitDefaultsHelp')}</small>
        {error ? (
          <div className="cleanup-actions">
            <button
              type="button"
              onClick={() => {
                fail(false)
                retry((n) => n + 1)
              }}
            >
              {t('compare.retry')}
            </button>
          </div>
        ) : !data ? (
          <div role="status">{t('hostPrefs.loading')}</div>
        ) : (
          <>
            <div>
              {t('settings.sourceControlAiEnabled')} ·{' '}
              {t(
                data.enabled === null
                  ? 'settings.gitNotReported'
                  : data.enabled
                    ? 'settings.reviewOn'
                    : 'settings.reviewOff',
              )}
            </div>
            <label>
              <span>{t('settings.gitAction')}</span>
              <Select
                compact
                aria-label={t('settings.gitAction')}
                value={action ?? ''}
                onChange={(v) => {
                  select(actions.find((a) => a === v))
                  set(undefined)
                }}
                options={[
                  { value: '', label: t('settings.pickAction') },
                  ...actions.map((a) => ({ value: a, label: t(`settings.${a}`) })),
                ]}
              />
            </label>
            {action &&
              (!fields ? (
                <small>{t('settings.gitNotReported')}</small>
              ) : (
                <>
                  <div>
                    {t('settings.agentPicker')} · {fields.agentId ?? t('settings.autoAction')}
                  </div>
                  <div>
                    {t('settings.actionSurface')} ·{' '}
                    {t(
                      fields.surface === 'chat'
                        ? 'settings.chat'
                        : fields.surface === 'terminal'
                          ? 'settings.terminal'
                          : 'projectValue.default',
                    )}
                  </div>
                  {data.model && (
                    <div style={{ overflowWrap: 'anywhere' }}>
                      {t('settings.gitModel')} · {data.model}
                    </div>
                  )}
                  {data.permission && (
                    <div>
                      {t('settings.agentPermission')} · {t(`settings.perm.${data.permission}`)}
                    </div>
                  )}
                  <label>
                    <span>{t('settings.actionTemplate')}</span>
                    <textarea readOnly rows={3} value={fields.commandInputTemplate ?? '{basePrompt}'} />
                  </label>
                  {fields.agentArgs && (
                    <details>
                      <summary>{t('settings.showArguments')}</summary>
                      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{fields.agentArgs}</pre>
                    </details>
                  )}
                </>
              ))}
          </>
        )}
        <div className="cleanup-actions">
          <button type="button" onClick={open}>
            {t('settings.openProjectActions')}
          </button>
        </div>
      </fieldset>
    </div>
  )
}
