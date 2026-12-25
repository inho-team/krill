import { useState } from 'react'
import { ProjectTerms, type ProjectValues } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'

export function ProjectDictionary({
  terms,
  change,
  busy,
  personal = false,
}: {
  terms: ProjectTerms
  change: (updates: Partial<ProjectValues>) => Promise<void | boolean>
  busy: boolean
  personal?: boolean
}) {
  const { t } = useI18n()
  const [term, spell] = useState('')
  const [alias, hear] = useState('')
  const [index, edit] = useState(-1)
  const [query, search] = useState('')
  const entry = { term: term.trim(), ...(alias.trim() ? { heardAs: alias.trim() } : {}) }
  const next = [...terms]
  next[index < 0 ? terms.length : index] = entry
  const full = index < 0 && terms.length >= 500
  const duplicate = terms.some((r, i) => i !== index && entry.term === r.term && entry.heardAs === r.heardAs)
  const valid = ProjectTerms.safeParse(next).success
  function select(i: number) {
    edit(i)
    spell(terms[i]?.term ?? '')
    hear(terms[i]?.heardAs ?? '')
  }
  return (
    <form
      className="quick-editor"
      data-setting={personal ? 'voicePersonal' : 'dictationTerms'}
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        if (!valid || duplicate || (await change({ dictationTerms: next })) === false) return
        select(-1)
        search('')
      }}
    >
      <fieldset disabled={busy}>
        <legend>
          {t(personal ? 'settings.voicePersonal' : 'settings.dictationTerms')} · {terms.length}/500
        </legend>
        <small>{t(personal ? 'settings.voicePersonalHint' : 'settings.termsHint')}</small>
        <label>
          {t('settings.termWord')}
          <input required maxLength={100} value={term} onChange={(e) => spell(e.target.value)} />
        </label>
        <label>
          {t('settings.termAlias')}
          <input maxLength={100} value={alias} onChange={(e) => hear(e.target.value)} />
        </label>
        {full && <small role="alert">{t('settings.termLimit')}</small>}
        {duplicate && <small role="alert">{t('settings.termDuplicate')}</small>}
        <div className="cleanup-actions">
          <button disabled={!valid} type="submit">
            {t(index === -1 ? 'settings.termAdd' : 'settings.termSave')}
          </button>
          {index !== -1 && (
            <button type="button" onClick={() => select(-1)}>
              {t('settings.termCancel')}
            </button>
          )}
        </div>
        {terms.length > 0 && (
          <>
            <label>
              {t('settings.termSearch')}
              <input
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault()
                }}
              />
            </label>
            <div style={{ maxHeight: 260, overflowY: 'auto' }}>
              {terms.map(
                (row, i) =>
                  [row.term, row.heardAs].some((v) => v?.toLowerCase().includes(query.trim().toLowerCase())) && (
                    <div key={i} className="quick-row">
                      <div>
                        {row.term}
                        {row.heardAs && <small> ← {row.heardAs}</small>}
                      </div>
                      <button type="button" disabled={index !== -1} onClick={() => select(i)}>
                        {t('settings.termEdit')}
                      </button>
                      <button
                        type="button"
                        disabled={index !== -1}
                        onClick={() => void change({ dictationTerms: terms.filter((_, n) => n !== i) })}
                      >
                        {t('settings.termDelete')}
                      </button>
                    </div>
                  ),
              )}
            </div>
          </>
        )}
      </fieldset>
    </form>
  )
}
