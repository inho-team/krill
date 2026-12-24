import { useEffect, useState } from 'react'
import type { NetworkState } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export function Advanced() {
  const { t } = useI18n()
  const api = window.pitter?.network
  const [state, setState] = useState<NetworkState>()
  const [draft, setDraft] = useState<NetworkState['settings']>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    let live = true
    api?.get().then(
      (result) => {
        if (live) {
          setState(result)
          setDraft(result.settings)
        }
      },
      () => {
        if (live) setError(true)
      },
    )
    return () => {
      live = false
    }
  }, [api])
  if (!api) return <p>{t('settings.networkDesktop')}</p>
  if (!draft || !state) return <p role="status">{t(error ? 'settings.networkError' : 'hostPrefs.loading')}</p>
  async function save() {
    if (!api || !draft || !state) return
    if (
      draft.httpProxyUrl.trim() &&
      (draft.httpProxyUrl !== state.settings.httpProxyUrl ||
        draft.httpProxyBypassRules !== state.settings.httpProxyBypassRules) &&
      !window.confirm(t('settings.proxyConfirm'))
    )
      return
    setSaving(true)
    setError(false)
    try {
      const result = await api.save(draft)
      if (!result) {
        setError(true)
        return
      }
      setState(result)
      setDraft(result.settings)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="prefs-group">
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.network')}</h3>
        <button
          disabled={saving}
          onClick={() =>
            setDraft({ electronHttp1CompatibilityMode: false, httpProxyUrl: '', httpProxyBypassRules: '' })
          }
        >
          {t('settings.restoreGroup')}
        </button>
      </div>
      <p>{t('settings.networkScope')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="prefs-list">
          <label>
            <span>{t('settings.http1')}</span>
            <input
              type="checkbox"
              disabled={saving}
              checked={draft.electronHttp1CompatibilityMode}
              onChange={(e) => setDraft({ ...draft, electronHttp1CompatibilityMode: e.target.checked })}
            />
          </label>
          <label>
            <span>
              {t('settings.proxy')}
              <small>{t('settings.proxyHint')}</small>
            </span>
            <input
              type="text"
              aria-label={t('settings.proxy')}
              autoComplete="off"
              spellCheck={false}
              maxLength={512}
              placeholder="http://proxy.example:8080"
              disabled={saving}
              value={draft.httpProxyUrl}
              onChange={(e) => setDraft({ ...draft, httpProxyUrl: e.target.value })}
            />
          </label>
          <label>
            <span>{t('settings.proxyBypass')}</span>
            <input
              type="text"
              placeholder="*.example.org, intranet"
              autoComplete="off"
              spellCheck={false}
              maxLength={2048}
              disabled={saving || !draft.httpProxyUrl}
              value={draft.httpProxyBypassRules}
              onChange={(e) => setDraft({ ...draft, httpProxyBypassRules: e.target.value })}
            />
          </label>
        </div>
        {error && <p role="alert">{t('settings.networkError')}</p>}
        {state.restart && <p role="status">{t('settings.networkRestart')}</p>}
        <div className="prefs-title">
          <button type="submit" disabled={saving || JSON.stringify(draft) === JSON.stringify(state.settings)}>
            {t('file.save')}
          </button>
        </div>
      </form>
    </section>
  )
}
