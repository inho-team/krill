import { Select } from '../theme/pick.js'
import type { ProjectPreferences, ProjectTerms, ProjectValues } from '@pitter/protocol'
import { useEffect, useMemo, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { createSpellingPass, languages, saveVocabulary, vocabulary, type Vocabulary } from '../voice/vocabulary.js'
import { ProjectDictionary } from './ProjectDictionary.js'

export function VoiceVocabulary({
  id,
  speech,
  client,
}: {
  id: string
  speech: PitterClient['speech']
  client: PitterClient['settings']
}) {
  const { t, lang } = useI18n()
  const [data, setData] = useState(() => vocabulary(id))
  const [host, setHost] = useState<ProjectTerms | null>()
  const [projects, setProjects] = useState<ProjectPreferences[] | null>()
  const [scope, select] = useState('personal')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [query, search] = useState('')
  const [sample, preview] = useState('')
  useEffect(() => {
    let live = true
    speech.manage(id, { op: 'vocabulary' }, lang).then(
      (result) => {
        if (live) setHost(result.terms ?? null)
      },
      () => {
        if (live) setHost(null)
      },
    )
    client.projects(id).then(
      (rows) => {
        if (live) setProjects(rows.filter((p) => p.git && p.values.dictationTerms))
      },
      () => {
        if (live) setProjects(null)
      },
    )
    return () => {
      live = false
    }
  }, [speech, client, id, lang, attempt])
  const project = projects?.find((p) => 'repo:' + p.id === scope)
  const names = new Intl.DisplayNames([lang], { type: 'language' })
  const correct = useMemo(() => createSpellingPass(data, host ?? undefined), [data, host])
  function save(next: Vocabulary) {
    try {
      if (!saveVocabulary(id, data, next)) {
        setData(vocabulary(id))
        retry((n) => n + 1)
        fail(t('settings.voiceTermsConflict'))
        return false
      }
      setData(next)
      fail('')
      return true
    } catch {
      fail(t('settings.voiceError'))
      return false
    }
  }
  async function change({ dictationTerms }: Partial<ProjectValues>) {
    if (!dictationTerms || busy) return false
    if (scope === 'personal') return save({ ...data, terms: dictationTerms })
    if (!project?.values.dictationTerms) return false
    setBusy(true)
    try {
      const updated = await client.changeProject(id, {
        id: project.id,
        previousTerms: project.values.dictationTerms,
        updates: { dictationTerms },
      })
      setProjects((rows) => rows?.map((p) => (p.id === updated.id ? updated : p)) ?? null)
      fail('')
      return true
    } catch {
      fail(t('settings.voiceError'))
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <label data-setting="voiceVocabulary">
        {t('settings.voiceVocabulary')}
        <Select
          compact
          aria-label={t('settings.voiceVocabulary')}
          disabled={busy}
          value={scope}
          onChange={(v) => {
            select(v)
            fail('')
            search('')
          }}
          options={[
            { value: 'personal', label: `${t('settings.voicePersonal')} · ${data.terms.length}` },
            { value: 'host', label: `${t('settings.voiceDeviceTerms')} · ${host?.length ?? '–'}` },
            ...(projects?.map((p) => ({
              value: 'repo:' + p.id,
              label: `${t('settings.dictationTerms')} · ${p.values.displayName} (${p.values.dictationTerms?.length})`,
            })) ?? []),
          ]}
        />
      </label>
      {(host === null || projects === null || error) && (
        <div role="alert">
          {error || t(host === null ? 'settings.voiceTermsUnavailable' : 'settings.voiceProjectUnavailable')}{' '}
          <button
            type="button"
            onClick={() => {
              fail('')
              select('personal')
              setData(vocabulary(id))
              retry((n) => n + 1)
            }}
          >
            {t('compare.retry')}
          </button>
        </div>
      )}
      {scope === 'host' && host && (
        <div data-setting="voiceDeviceTerms">
          <label>
            {t('settings.termSearch')}
            <input type="search" value={query} onChange={(e) => search(e.target.value)} />
          </label>
          <div style={{ maxHeight: 240, overflow: 'auto', overflowWrap: 'anywhere' }}>
            {host
              .filter((row) =>
                [row.term, row.heardAs].some((s) => s?.toLowerCase().includes(query.trim().toLowerCase())),
              )
              .map((row, i) => (
                <div className="quick-row" key={i}>
                  {row.term}
                  {row.heardAs && <small> ← {row.heardAs}</small>}
                </div>
              ))}
          </div>
        </div>
      )}
      {(scope === 'personal' || project?.values.dictationTerms) && (
        <ProjectDictionary
          key={scope + attempt}
          personal={scope === 'personal'}
          terms={project?.values.dictationTerms ?? data.terms}
          busy={busy}
          change={change}
        />
      )}
      <label className="quick-check" data-setting="voiceClean">
        <input
          type="checkbox"
          checked={data.removeFillers}
          onChange={(e) => save({ ...data, removeFillers: e.target.checked })}
        />
        {t('settings.voiceClean')}
      </label>
      <label data-setting="voiceLanguage">
        {t('settings.voiceLanguage')}
        <Select
          compact
          aria-label={t('settings.voiceLanguage')}
          value={data.language}
          onChange={(v) => save({ ...data, language: v })}
          options={languages.map((l) => ({
            value: l,
            label: l === 'auto' ? t('hostPrefs.auto') : (names.of(l) ?? l),
          }))}
        />
      </label>
      <small>{t('settings.voiceLanguageHint')}</small>
      <label data-setting="voicePreview">
        {t('settings.voicePreview')}
        <textarea
          rows={2}
          maxLength={2000}
          value={sample}
          placeholder={t('settings.voiceExample')}
          onChange={(e) => preview(e.target.value)}
        />
      </label>
      <small>{t('settings.voicePreviewHint')}</small>
      {sample && <output style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{correct(sample)}</output>}
    </>
  )
}
