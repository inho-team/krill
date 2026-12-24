import { CleanupRules, type CleanupPreview } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const keys = ['botWorkspaces', 'merged', 'unchanged', 'inactive', 'automationRuns', 'orchestrationWorkers'] as const
export function Cleanup({ id, client }: { id: string; client: PitterClient['settings'] }) {
  const { t } = useI18n()
  const [before, baseline] = useState<CleanupRules>()
  const [draft, set] = useState<CleanupRules>()
  const [preview, show] = useState<CleanupPreview>()
  const [confirmed, confirm] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [saved, mark] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    client.cleanup(id).then(
      (r) => {
        if (live) {
          baseline(r)
          set(r)
        }
      },
      (e) => live && fail(String(e)),
    )
    return () => {
      live = false
    }
  }, [client, id, attempt])
  function edit(r: CleanupRules) {
    set(r)
    show(undefined)
    mark(false)
    confirm(false)
  }
  async function submit() {
    if (!draft || !before || busy) return
    wait(true)
    try {
      const data = { before, rules: draft }
      if (!preview) {
        show(await client.previewCleanup(id, data))
        return
      }
      if (!confirmed) return
      const next = await client.saveCleanup(id, data)
      baseline(next)
      edit(next)
      mark(true)
    } catch (e) {
      fail(String(e))
    } finally {
      wait(false)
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
            show(undefined)
            retry((v) => v + 1)
          }}
        >
          {t('compare.retry')}
        </button>
      </div>
    )
  if (!draft || !before) return <span role="status">{t('hostPrefs.loading')}</span>
  const dirty = JSON.stringify(before) !== JSON.stringify(draft)
  return (
    <form
      className="cleanup-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!preview) void submit()
      }}
    >
      <p>{t('settings.cleanupWarning')}</p>
      <div className="prefs-list">
        {keys.map((k) => {
          const rule = draft[k]
          if (!rule) return null
          const unsupported = k === 'inactive' && draft.inactive.action === 'archive'
          return (
            <div key={k}>
              <label>
                <span>
                  {t(`settings.cleanup.${k}`)}
                  {unsupported && <small>{t('hostPrefs.readOnly')}</small>}
                </span>
                <input
                  type="checkbox"
                  disabled={busy || unsupported}
                  checked={rule.enabled}
                  onChange={(e) => edit({ ...draft, [k]: { ...rule, enabled: e.target.checked } })}
                />
              </label>
              {'afterDays' in rule && rule.enabled && (
                <label>
                  <span>{t('settings.cleanupDays')}</span>
                  <input
                    type="number"
                    disabled={busy || unsupported}
                    required
                    min={1}
                    max={3650}
                    value={rule.afterDays || ''}
                    onChange={(e) => edit({ ...draft, [k]: { ...rule, afterDays: Number(e.target.value) } })}
                  />
                </label>
              )}
            </div>
          )
        })}
        <label>
          <span>
            {t('settings.cleanup.keepWhen')}
            <small>{t('settings.cleanupIgnored')}</small>
          </span>
          <input
            type="checkbox"
            disabled={busy}
            checked={draft.keepWhen === 'any-local-files'}
            onChange={(e) => edit({ ...draft, keepWhen: e.target.checked ? 'any-local-files' : 'uncommitted' })}
          />
        </label>
      </div>
      {preview && (
        <div role="status">
          <p>{t('settings.cleanupCount', { n: preview.remove.length, kept: preview.kept })}</p>
          {preview.remove.map((r, i) => (
            <div key={i}>
              {r.project} / {r.workspace}
            </div>
          ))}
          <p>{t('settings.cleanupSchedule')}</p>
        </div>
      )}
      {saved && <p role="status">{t('settings.cleanupSaved')}</p>}
      {preview && dirty && (
        <label>
          <input type="checkbox" checked={confirmed} disabled={busy} onChange={(e) => confirm(e.target.checked)} />{' '}
          {t('settings.cleanupConfirm')}
        </label>
      )}
      <div className="cleanup-actions">
        <button type="button" disabled={!dirty || busy} onClick={() => edit(before)}>
          {t('settings.cleanupDiscard')}
        </button>
        {preview ? (
          <button key="save" type="button" disabled={busy || !dirty || !confirmed} onClick={() => void submit()}>
            {t('settings.cleanupSave')}
          </button>
        ) : (
          <button key="preview" type="submit" disabled={busy || !CleanupRules.safeParse(draft).success}>
            {t('settings.cleanupPreview')}
          </button>
        )}
        {busy && <span role="status">{t('settings.cleanupWaiting')}</span>}
      </div>
    </form>
  )
}
