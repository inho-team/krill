import { DEFAULT_PROFILE, type BrowserPrefs, type BrowserProfile, type BrowserProfileScope } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton, browserErrorText } from './AddressBar.js'
import './browser.css'

export const profileName = (profiles: BrowserProfile[], id: string | undefined, t: Translate) =>
  profiles.find((p) => p.id === id)?.name ?? t('browser.profileDefault')

/** Profiles to choose from. The default profile comes first. */
export function ProfileOptions({ profiles }: { profiles: BrowserProfile[] }) {
  const { t } = useI18n()
  return (
    <>
      <option value={DEFAULT_PROFILE}>{t('browser.profileDefault')}</option>
      {profiles.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </>
  )
}

/** Creates profiles with separate cookies and logins, and chooses which one new tabs use. */
export function ProfilesDialog({
  api,
  profiles,
  prefs,
  project,
  onClose,
}: {
  api: PitterClient['browser']
  profiles: BrowserProfile[]
  prefs: BrowserPrefs
  /** The project of the currently selected worktree. */
  project: { id: string; name: string } | undefined
  onClose(): void
}) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  /** Deletes only after a second press. */
  const [sure, setSure] = useState<string>()
  const [failed, setFailed] = useState<string>()
  useEscape(onClose)
  const run = (p: Promise<unknown>, done = () => {}) => {
    setFailed(undefined)
    void p.then(done, (e: unknown) => setFailed(browserErrorText(e, t)))
  }
  return (
    <div className="browser-history" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('browser.profiles')}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 8 }}>
          <h2 style={{ flex: 1, margin: 0, fontSize: 13.5 }}>{t('browser.profiles')}</h2>
          <BarButton label={t('browser.profilesClose')} disabled={false} onClick={onClose}>
            <CloseIcon size={14} />
          </BarButton>
        </div>
        <p style={{ margin: '6px 8px 0', fontSize: 12.5, color: 'var(--muted)' }}>{t('browser.profilesNote')}</p>
        {failed && (
          <p role="alert" style={{ margin: '10px 8px 0', fontSize: 12.5, color: 'var(--redtext)' }}>
            {failed}
          </p>
        )}
        <ul>
          <li className="browser-permission">
            <span>{t('browser.profileDefault')}</span>
          </li>
          {profiles.map((p) => (
            <li key={p.id} className="browser-permission">
              <input
                key={p.name}
                aria-label={t('browser.profileRename', { name: p.name })}
                defaultValue={p.name}
                maxLength={50}
                style={{ marginLeft: -9 }}
                onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
                onBlur={(e) => {
                  const next = e.target.value.trim()
                  if (!next) e.target.value = p.name
                  else if (next !== p.name) run(api.renameProfile(p.id, next))
                }}
              />
              <button
                type="button"
                className="text"
                aria-label={t(sure === p.id ? 'browser.profileDeleteSure' : 'browser.profileDelete', { name: p.name })}
                onBlur={() => setSure(undefined)}
                onClick={() => {
                  if (sure !== p.id) return setSure(p.id)
                  setSure(undefined)
                  run(api.deleteProfile(p.id))
                }}
              >
                {t(sure === p.id ? 'browser.profileDeleteShortSure' : 'browser.profileDeleteShort')}
              </button>
            </li>
          ))}
        </ul>
        <form
          className="browser-strip"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) run(api.createProfile(name.trim()), () => setName(''))
          }}
        >
          <input
            aria-label={t('browser.profileNew')}
            placeholder={t('browser.profileNew')}
            value={name}
            maxLength={50}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="text" disabled={!name.trim()}>
            {t('browser.profileCreate')}
          </button>
        </form>
        <label className="browser-permission">
          <span>{t('browser.profileScope')}</span>
          <select
            value={prefs.scope}
            onChange={(e) => run(api.setPrefs({ scope: e.target.value as BrowserProfileScope }))}
          >
            <option value="shared">{t('browser.profileScope.shared')}</option>
            <option value="project">{t('browser.profileScope.project')}</option>
            <option value="worktree">{t('browser.profileScope.worktree')}</option>
          </select>
        </label>
        {prefs.scope === 'shared' && (
          <label className="browser-permission">
            <span>{t('browser.profileNewTab')}</span>
            <select value={prefs.profile} onChange={(e) => run(api.setPrefs({ profile: e.target.value }))}>
              <ProfileOptions profiles={profiles} />
            </select>
          </label>
        )}
        {project && (
          <label className="browser-permission">
            <span>{t('browser.profileProject', { name: project.name })}</span>
            <select
              value={prefs.projects[project.id] ?? ''}
              onChange={(e) => run(api.setPrefs({ project: { id: project.id, profile: e.target.value || null } }))}
            >
              <option value="">{t('browser.profileProjectNone')}</option>
              <ProfileOptions profiles={profiles} />
            </select>
          </label>
        )}
      </div>
    </div>
  )
}
