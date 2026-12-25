import { useContext, useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { loadSuggestions, matchPlugin, ReviewContext, setOptions, skip, useSuggestions } from './plugin-suggestions.js'

export function SuggestionSettings({ host }: { host: string }) {
  const { t } = useI18n()
  const state = useSuggestions(host)
  const request = useRef<AbortController | null>(null)
  const [status, set] = useState<'busy' | 'failed'>()
  useEffect(
    () => () => {
      request.current?.abort()
      request.current = null
    },
    [],
  )
  async function load() {
    const controller = new AbortController()
    request.current = controller
    set('busy')
    const timeout = setTimeout(() => controller.abort(), 20000)
    try {
      await loadSuggestions(host, controller.signal)
      if (request.current === controller) set(undefined)
    } catch {
      if (request.current === controller) set('failed')
    } finally {
      clearTimeout(timeout)
      controller.abort()
    }
  }
  if (!state) return null
  const on = state.options.pluginFileTypeSuggestions !== false
  const excluded = state.options.pluginDismissedFileTypes ?? []
  return (
    <div data-setting="pluginSuggestions" style={{ display: 'grid', gap: 8 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input
          type="checkbox"
          style={{ accentColor: 'var(--accent)' }}
          checked={on}
          onChange={(e) => setOptions(host, { pluginFileTypeSuggestions: e.target.checked })}
        />
        {t('settings.pluginSuggestions')}
      </label>
      {on && (
        <>
          <small>{t('settings.pluginSuggestionHelp')}</small>
          {state.catalog ? (
            <div className="cleanup-actions">
              <button disabled={status === 'busy'} onClick={() => void load()}>
                {t(status === 'busy' ? 'hostPrefs.loading' : 'settings.pluginSuggestionLoad')}
              </button>
              {state.entries && (
                <small role="status">{t('settings.pluginSuggestionCount', { n: state.entries.length })}</small>
              )}
            </div>
          ) : (
            <small>{t('settings.pluginSuggestionMissing')}</small>
          )}
          {status === 'failed' && <small role="alert">{t('settings.pluginReadFailed')}</small>}
        </>
      )}
      {!!excluded.length && (
        <div className="cleanup-actions">
          <small>{t('settings.pluginSuggestionIgnored')}</small>
          {excluded.map((ext) => (
            <button
              key={ext}
              aria-label={t('settings.pluginSuggestionRestore', { ext })}
              onClick={() => setOptions(host, { pluginDismissedFileTypes: excluded.filter((x) => x !== ext) })}
            >
              .{ext} ×
            </button>
          ))}
          <button onClick={() => setOptions(host, { pluginDismissedFileTypes: [] })}>
            {t('settings.pluginSuggestionClear')}
          </button>
        </div>
      )}
      {state.unsaved && <small role="alert">{t('settings.pluginSuggestionUnsaved')}</small>}
    </div>
  )
}

export function FileSuggestion({ host, path, binary }: { host: string; path: string; binary: boolean }) {
  const { t } = useI18n()
  const open = useContext(ReviewContext)
  const state = useSuggestions(host)
  const ext = state?.rules.fileTypeOfPath(path)
  const candidate = ext && state?.entries?.some((row) => row.fileTypes.includes(ext))
  const [editorOnly, set] = useState<boolean>()
  useEffect(() => {
    if (!candidate || binary) return
    let live = true
    void Promise.all([import('@codemirror/language'), import('@codemirror/language-data')])
      .then(([cm, data]) => {
        if (live) set(!!cm.LanguageDescription.matchFilename(data.languages, path.split('/').at(-1)!))
      })
      .catch(() => {
        if (live) set(true)
      })
    return () => {
      live = false
    }
  }, [path, candidate, binary])
  if (!state?.catalog || !ext || !candidate || !open || (!binary && editorOnly === undefined)) return null
  const entry = matchPlugin(state, ext, !binary && !!editorOnly)
  if (!entry) return null
  const item = { host, catalog: state.catalog.id, id: entry.id, extension: ext, editorOnly: !binary && !!editorOnly }
  return (
    <div className="cleanup-actions" style={{ padding: '8px 16px', flexWrap: 'wrap', overflowWrap: 'anywhere' }}>
      <span>{t('settings.pluginSuggestionOffer', { ext, name: entry.name || entry.id })}</span>
      <button onClick={() => open(item)}>{t('settings.pluginChoose')}</button>
      <button onClick={() => skip(host, ext)}>{t('settings.pluginSuggestionLater')}</button>
      <button
        onClick={() =>
          setOptions(host, { pluginDismissedFileTypes: [...(state.options.pluginDismissedFileTypes ?? []), ext] })
        }
      >
        {t('settings.pluginSuggestionNever', { ext })}
      </button>
    </div>
  )
}
