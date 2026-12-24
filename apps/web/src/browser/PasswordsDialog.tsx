import {
  DEFAULT_PROFILE,
  type BrowserProfile,
  type PasswordFail,
  type PasswordList,
  type PasswordMerge,
  type SavedLogin,
} from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PasswordBridge } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton } from './AddressBar.js'
import { ProfileOptions } from './ProfilesDialog.js'
import './browser.css'

export const hostOf = (origin: string) => URL.parse(origin)?.host ?? origin
/** 열어 고치는 중인 항목. login이 없으면 새로 적는 것이다. */
type Opened = { login?: SavedLogin; password: string; note: string }

/** 저장한 비밀번호를 보고, 고치고, 지우고, 파일에서 가져온다. */
export function PasswordsDialog({
  api,
  profiles,
  profile: first = DEFAULT_PROFILE,
  onClose,
}: {
  api: PasswordBridge
  profiles: BrowserProfile[]
  /** 지금 탭의 프로필. */
  profile?: string | undefined
  onClose(): void
}) {
  const { t } = useI18n()
  const [profile, setProfile] = useState(first)
  const [all, setAll] = useState<PasswordList>()
  const [text, setText] = useState('')
  const [opened, setOpened] = useState<Opened>()
  const [failed, setFailed] = useState<PasswordFail>()
  const [said, setSaid] = useState('')
  const [sure, setSure] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  /** 프로필을 바꾼 뒤에 온 앞 프로필의 답은 버린다. */
  const turn = useRef(0)
  useEscape(() => (opened ? setOpened(undefined) : onClose()))

  const load = useCallback(() => {
    const mine = ++turn.current
    return api.act({ do: 'list', profile }).then((got) => {
      if (mine !== turn.current) return
      if ('failed' in got) setFailed('unavailable')
      else setAll(got)
    })
  }, [api, profile])
  useEffect(() => {
    void load()
  }, [load])
  const locked = all?.state === 'locked'
  useEffect(() => {
    if (!locked) return
    const timer = setInterval(() => void load(), 1000)
    return () => clearInterval(timer)
  }, [locked, load])

  /** 됐으면 true. */
  const run = async (a: Parameters<PasswordBridge['act']>[0], done = '') => {
    setFailed(undefined)
    setSaid('')
    const got = (await api.act(a)) as { failed?: PasswordFail }
    if (got.failed) setFailed(got.failed)
    else setSaid(done)
    await load()
    return !got.failed
  }
  const open = async (login: SavedLogin) => {
    setFailed(undefined)
    setSaid('')
    const got = await api.act({ do: 'show', profile, id: login.id })
    if ('failed' in got) return setFailed(got.failed)
    setOpened({ login, ...got })
  }
  const importCsv = async (f: File) => {
    setFailed(undefined)
    setSaid('')
    const got = await api.act({ do: 'csv', profile, text: await f.text() })
    if ('failed' in got) return setFailed(got.failed)
    setSaid(mergeText(got, t))
    await load()
  }
  const word = text.trim().toLowerCase()
  const shown = all?.logins.filter((l) => `${hostOf(l.origin)} ${l.username}`.toLowerCase().includes(word)) ?? []
  const ready = all?.state === 'ready'
  return (
    <div className="browser-history" onMouseDown={(e) => e.target === e.currentTarget && !opened && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('passwords')} className="browser-import browser-passwords">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 8 }}>
          <h2 style={{ flex: 1, margin: 0, fontSize: 13.5 }}>{t('passwords')}</h2>
          <BarButton label={t('passwords.close')} disabled={false} onClick={onClose}>
            <CloseIcon size={14} />
          </BarButton>
        </div>
        {failed && (
          <p role="alert" className="bad">
            {t(`passwords.fail.${failed}`)}
          </p>
        )}
        {said && <p role="status">{said}</p>}
        {opened ? (
          <LoginForm
            key={opened.login?.id ?? 'new'}
            {...opened}
            onCancel={() => setOpened(undefined)}
            onRemove={async (id) => {
              if (await run({ do: 'remove', profile, id }, t('passwords.removed'))) setOpened(undefined)
            }}
            onSave={async ({ site, ...v }) => {
              const { login } = opened
              const ok = await run(
                login ? { do: 'edit', profile, id: login.id, ...v } : { do: 'add', profile, site, ...v },
                t('passwords.saved'),
              )
              if (ok) setOpened(undefined)
            }}
          />
        ) : (
          <>
            {profiles.length > 0 && (
              <label className="browser-permission">
                <span>{t('browser.profile')}</span>
                <select
                  value={profile}
                  onChange={(e) => {
                    setAll(undefined)
                    setSaid('')
                    setFailed(undefined)
                    setSure(false)
                    setProfile(e.target.value)
                  }}
                >
                  <ProfileOptions profiles={profiles} />
                </select>
              </label>
            )}
            {all && !ready && <p>{t(`passwords.state.${all.state as 'locked' | 'off' | 'broken'}`)}</p>}
            {all?.state === 'broken' && (
              <footer>
                <button type="button" onClick={() => void run({ do: 'startOver', profile })}>
                  {t('passwords.startOver')}
                </button>
              </footer>
            )}
            {ready && (
              <>
                {all.logins.length > 0 && (
                  <div className="browser-strip">
                    <input
                      aria-label={t('passwords.find')}
                      placeholder={t('passwords.find')}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  </div>
                )}
                {all.logins.length === 0 && <p>{t('passwords.none')}</p>}
                {all.logins.length > 0 && shown.length === 0 && <p>{t('passwords.notFound')}</p>}
                <ul>
                  {shown.map((l) => {
                    const name = `${hostOf(l.origin)} ${l.username}`.trim()
                    return (
                      <li key={l.id} className="browser-login">
                        <button
                          type="button"
                          aria-label={t('passwords.open', { name })}
                          title={l.origin}
                          onClick={() => void open(l)}
                        >
                          <span className="browser-clip">{hostOf(l.origin)}</span>
                          <span className="browser-clip dim">{l.username || t('passwords.noUser')}</span>
                        </button>
                        <button
                          type="button"
                          className="text"
                          aria-label={t('passwords.copyOf', { name })}
                          onClick={() => void run({ do: 'copy', profile, id: l.id }, t('passwords.copied'))}
                        >
                          {t('passwords.copy')}
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {all.never.length > 0 && (
                  <>
                    <h3>{t('passwords.never')}</h3>
                    <ul>
                      {all.never.map((origin) => (
                        <li key={origin} className="browser-permission">
                          <span>{hostOf(origin)}</span>
                          <button
                            type="button"
                            className="text"
                            aria-label={t('passwords.askAgainOf', { host: hostOf(origin) })}
                            onClick={() => void run({ do: 'askAgain', profile, origin })}
                          >
                            {t('passwords.askAgain')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <label className="browser-permission">
                  <span>{t('passwords.offer')}</span>
                  <input
                    type="checkbox"
                    checked={all.prefs.offer}
                    onChange={(e) => void run({ do: 'prefs', offer: e.target.checked })}
                  />
                </label>
                <label className="browser-permission">
                  <span>{t('passwords.confirmFill')}</span>
                  <input
                    type="checkbox"
                    checked={all.prefs.confirmFill && all.check !== 'none'}
                    disabled={all.check !== 'touch-id'}
                    onChange={(e) => void run({ do: 'prefs', confirmFill: e.target.checked })}
                  />
                </label>
                <p>{t(`passwords.check.${all.check}`)}</p>
                <footer>
                  {all.logins.length > 0 && (
                    <button
                      type="button"
                      style={{ marginRight: 'auto' }}
                      onBlur={() => setSure(false)}
                      onClick={() => {
                        if (!sure) return setSure(true)
                        setSure(false)
                        void run({ do: 'removeAll', profile }, t('passwords.removedAll'))
                      }}
                    >
                      {t(sure ? 'passwords.removeAllSure' : 'passwords.removeAll')}
                    </button>
                  )}
                  <input
                    ref={file}
                    type="file"
                    accept=".csv,text/csv"
                    hidden
                    aria-label={t('passwords.csv')}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void importCsv(f)
                    }}
                  />
                  <button type="button" onClick={() => file.current?.click()}>
                    {t('passwords.csv')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFailed(undefined)
                      setSaid('')
                      setOpened({ password: '', note: '' })
                    }}
                  >
                    {t('passwords.add')}
                  </button>
                </footer>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** 가져온 결과를 한 줄로 적는다. */
export function mergeText(m: PasswordMerge & { locked?: number }, t: ReturnType<typeof useI18n>['t']): string {
  return [
    t('passwords.merged', { n: m.imported }),
    m.duplicates && t('passwords.mergedSame', { n: m.duplicates }),
    m.conflicts && t('passwords.mergedKept', { n: m.conflicts }),
    m.invalid && t('browser.importSkipped', { n: m.invalid }),
    m.locked && t('browser.importLocked', { n: m.locked }),
  ]
    .filter(Boolean)
    .join(' ')
}

function LoginForm({
  login,
  password: savedPassword,
  note: savedNote,
  onSave,
  onRemove,
  onCancel,
}: Opened & {
  onSave(v: { site: string; username: string; password: string; note: string }): void
  onRemove(id: string): void
  onCancel(): void
}) {
  const { t } = useI18n()
  const [site, setSite] = useState(login?.origin ?? '')
  const [username, setUsername] = useState(login?.username ?? '')
  const [password, setPassword] = useState(savedPassword)
  const [note, setNote] = useState(savedNote)
  const [visible, setVisible] = useState(false)
  const [sure, setSure] = useState(false)
  const plain = { autoComplete: 'off', spellCheck: false, autoCapitalize: 'off', maxLength: 1000 } as const
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ site, username, password, note })
      }}
    >
      <label className="browser-field">
        <span>{t('passwords.site')}</span>
        <input
          {...plain}
          maxLength={2048}
          autoFocus={!login}
          readOnly={!!login}
          placeholder="example.com"
          value={site}
          onChange={(e) => setSite(e.target.value)}
        />
      </label>
      <label className="browser-field">
        <span>{t('passwords.user')}</span>
        <input {...plain} value={username} onChange={(e) => setUsername(e.target.value)} />
      </label>
      <div style={{ display: 'flex', alignItems: 'end' }}>
        <label className="browser-field" style={{ flex: 1 }}>
          <span>{t('passwords.password')}</span>
          <input
            {...plain}
            type={visible ? 'text' : 'password'}
            className={visible ? 'mono' : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="text browser-reveal"
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {t(visible ? 'passwords.hide' : 'passwords.show')}
        </button>
      </div>
      <label className="browser-field">
        <span>{t('passwords.note')}</span>
        <input {...plain} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <footer>
        {login && (
          <button
            type="button"
            style={{ marginRight: 'auto' }}
            onBlur={() => setSure(false)}
            onClick={() => (sure ? onRemove(login.id) : setSure(true))}
          >
            {t(sure ? 'passwords.removeSure' : 'passwords.remove')}
          </button>
        )}
        <button type="button" onClick={onCancel}>
          {t('passwords.back')}
        </button>
        <button type="submit" disabled={!password || !site.trim()}>
          {t('passwords.save')}
        </button>
      </footer>
    </form>
  )
}
