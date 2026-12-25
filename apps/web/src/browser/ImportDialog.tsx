import {
  DEFAULT_PROFILE,
  type BrowserImportDone,
  type BrowserImportFail,
  type BrowserImportSite,
  type BrowserImportSource,
  type BrowserProfile,
  type ExtensionImported,
} from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton, browserErrorText } from './AddressBar.js'
import { failText } from './extensions/useExtensions.js'
import { mergeText } from './PasswordsDialog.js'
import { ProfileOptions } from './ProfilesDialog.js'
import './browser.css'

type Done = BrowserImportDone & { extensions?: ExtensionImported }
type Work = { source: string; from: string; into: string }

/** 확장은 데스크톱 앱이 웹 스토어에서 받는다. 받은 뒤 권한을 한 번에 묻는다. */
const importExtensions = ({ source, from, into }: Work): Promise<ExtensionImported> =>
  window
    .pitter!.extensions!.act({ do: 'import', profile: into, source, from })
    .catch((e: unknown) => ({ ok: false, why: 'other', error: String(e) }))

/** 이 맥에 깔린 다른 브라우저의 쿠키, 비밀번호, 방문 기록, 확장 프로그램을 내 프로필로 가져온다. */
export function ImportDialog({
  api,
  profiles,
  into: first = DEFAULT_PROFILE,
  onClose,
}: {
  api: PitterClient['browser']
  profiles: BrowserProfile[]
  /** 지금 탭의 프로필. */
  into?: string | undefined
  onClose(): void
}) {
  const { t } = useI18n()
  const [sources, setSources] = useState<BrowserImportSource[]>()
  const [sourceId, setSourceId] = useState('')
  const [profileId, setProfileId] = useState('')
  const [into, setInto] = useState(first)
  const [cookies, setCookies] = useState(true)
  const [history, setHistory] = useState(true)
  const [passwords, setPasswords] = useState(false)
  const [extensions, setExtensions] = useState(false)
  /** 넣을 프로필에서 확장을 쓰는지. 이 앱이 확장을 돌리지 못하면 없다. */
  const [uses, setUses] = useState<{ profile: string; on: boolean }>()
  /** 없으면 모든 사이트. */
  const [picked, setPicked] = useState<Set<string>>()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Done>()
  const [failed, setFailed] = useState<string>()
  const file = useRef<HTMLInputElement>(null)
  useEscape(onClose)
  useEffect(() => {
    api.importSources().then(
      (all) => {
        setSources(all)
        setSourceId(all[0]?.id ?? '')
        setProfileId(all[0]?.profiles[0]?.id ?? '')
      },
      (e: unknown) => setFailed(browserErrorText(e, t)),
    )
  }, [api, t])
  useEffect(() => {
    let off = false
    void window.pitter?.extensions?.act({ do: 'list', profile: into }).then(
      (l) => !off && setUses('on' in l && !l.broken ? { profile: into, on: l.on } : undefined),
      () => {},
    )
    return () => {
      off = true
    }
  }, [into, done])
  const source = sources?.find((s) => s.id === sourceId)
  /** 비밀번호를 풀 수 있는 것은 크로미엄뿐이고, 저장할 곳은 맥 앱에만 있다. */
  const chromium = !!source && sourceId !== 'safari' && sourceId !== 'firefox'
  const canPasswords = chromium && !!window.pitter?.passwords
  const withPasswords = passwords && canPasswords
  const canExtensions = chromium && !!uses
  const withExtensions = extensions && canExtensions
  const reset = () => {
    setPicked(undefined)
    setDone(undefined)
  }
  const run = (p: Promise<Done>) => {
    setBusy(true)
    setDone(undefined)
    setFailed(undefined)
    void p.then(setDone, (e: unknown) => setFailed(browserErrorText(e, t))).finally(() => setBusy(false))
  }
  return (
    <div className="browser-history" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('browser.import')} className="browser-import">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 8 }}>
          <h2 style={{ flex: 1, margin: 0, fontSize: 13.5 }}>{t('browser.import')}</h2>
          <BarButton label={t('browser.importClose')} disabled={false} onClick={onClose}>
            <CloseIcon size={14} />
          </BarButton>
        </div>
        {sources?.length === 0 && <p>{t('browser.importNone')}</p>}
        {source && (
          <>
            <label className="browser-permission">
              <span>{t('browser.importFrom')}</span>
              <select
                value={sourceId}
                disabled={busy}
                onChange={(e) => {
                  setSourceId(e.target.value)
                  setProfileId(sources!.find((s) => s.id === e.target.value)?.profiles[0]?.id ?? '')
                  reset()
                }}
              >
                {sources!.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {source.profiles.length > 1 && (
              <label className="browser-permission">
                <span>{t('browser.importProfile')}</span>
                <select
                  value={profileId}
                  disabled={busy}
                  onChange={(e) => {
                    setProfileId(e.target.value)
                    reset()
                  }}
                >
                  {source.profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.account ? `${p.name} (${p.account})` : p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        <label className="browser-permission">
          <span>{t('browser.importInto')}</span>
          <select value={into} disabled={busy} onChange={(e) => setInto(e.target.value)}>
            <ProfileOptions profiles={profiles} />
          </select>
        </label>
        {source && (
          <>
            <label className="browser-permission">
              <span>{t('browser.importHistory')}</span>
              <input type="checkbox" checked={history} disabled={busy} onChange={(e) => setHistory(e.target.checked)} />
            </label>
            {canPasswords && (
              <label className="browser-permission">
                <span>{t('passwords')}</span>
                <input
                  type="checkbox"
                  checked={passwords}
                  disabled={busy}
                  onChange={(e) => setPasswords(e.target.checked)}
                />
              </label>
            )}
            {canExtensions && (
              <label className="browser-permission">
                <span>{t('extensions')}</span>
                <input
                  type="checkbox"
                  checked={extensions}
                  disabled={busy}
                  onChange={(e) => setExtensions(e.target.checked)}
                />
              </label>
            )}
            {withExtensions && <p>{t('browser.importExtensionsNote')}</p>}
            {withExtensions && uses?.profile === into && !uses.on && <p>{t('extensions.diskNote')}</p>}
            <label className="browser-permission">
              <span>{t('browser.importCookies')}</span>
              <input type="checkbox" checked={cookies} disabled={busy} onChange={(e) => setCookies(e.target.checked)} />
            </label>
            {cookies && (
              <label className="browser-permission">
                <span>{t('browser.importSites')}</span>
                <select
                  value={picked ? 'some' : 'all'}
                  disabled={busy}
                  onChange={(e) => setPicked(e.target.value === 'some' ? new Set() : undefined)}
                >
                  <option value="all">{t('browser.importSitesAll')}</option>
                  <option value="some">{t('browser.importSitesSome')}</option>
                </select>
              </label>
            )}
            {cookies && picked && (
              <SitePicker
                key={`${sourceId} ${profileId}`}
                load={() => api.importSites(sourceId, profileId)}
                picked={picked}
                onPick={setPicked}
              />
            )}
            {(cookies || withPasswords) && chromium && <p>{t('browser.importKeychain', { name: source.name })}</p>}
          </>
        )}
        {failed && (
          <p role="alert" className="bad">
            {failed}
          </p>
        )}
        {done && <Result done={done} />}
        <footer>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            hidden
            aria-label={t('browser.importFile')}
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) run(f.text().then((text) => api.importFile(text, into)))
            }}
          />
          <button type="button" disabled={busy} onClick={() => file.current?.click()}>
            {t('browser.importFile')}
          </button>
          {source && (
            <button
              type="button"
              disabled={
                busy || !(cookies || history || withPasswords || withExtensions) || (cookies && picked?.size === 0)
              }
              onClick={() =>
                run(
                  (async () => {
                    const got: Done =
                      cookies || history || withPasswords
                        ? await api.import({
                            source: sourceId,
                            profile: profileId,
                            into,
                            cookies,
                            history,
                            ...(withPasswords ? { passwords: true } : {}),
                            ...(cookies && picked ? { sites: [...picked] } : {}),
                          })
                        : {}
                    if (!withExtensions) return got
                    // 확장을 켜면 프로필의 세션이 바뀌므로 쿠키를 다 넣은 뒤에 한다.
                    return { ...got, extensions: await importExtensions({ source: sourceId, from: profileId, into }) }
                  })(),
                )
              }
            >
              {t(busy ? 'browser.importing' : 'browser.importDo')}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}

function SitePicker({
  load,
  picked,
  onPick,
}: {
  load(): Promise<{ sites: BrowserImportSite[]; failed?: BrowserImportFail }>
  picked: Set<string>
  onPick(next: Set<string>): void
}) {
  const { t } = useI18n()
  const [found, setFound] = useState<Awaited<ReturnType<typeof load>>>()
  const [text, setText] = useState('')
  const first = useRef(load)
  useEffect(() => {
    first.current().then(setFound, () => setFound({ sites: [], failed: 'unreadable' }))
  }, [])
  if (!found) return null
  if (found.failed || !found.sites.length)
    return (
      <p role="alert" className="bad">
        {t(`browser.importFail.${found.failed ?? 'empty'}`)}
      </p>
    )
  const word = text.trim().toLowerCase()
  return (
    <>
      <div className="browser-strip">
        <input
          aria-label={t('browser.importSiteFind')}
          placeholder={t('browser.importSiteFind')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <ul>
        {found.sites
          .filter((s) => s.site.includes(word))
          .map((s) => (
            <li key={s.site}>
              <label className="browser-permission">
                <input
                  type="checkbox"
                  aria-label={s.site}
                  checked={picked.has(s.site)}
                  onChange={(e) => {
                    const next = new Set(picked)
                    if (e.target.checked) next.add(s.site)
                    else next.delete(s.site)
                    onPick(next)
                  }}
                />
                <span>{s.site}</span>
                <small style={{ color: 'var(--muted)' }}>{t('browser.importSiteCookies', { n: s.cookies })}</small>
              </label>
            </li>
          ))}
      </ul>
    </>
  )
}

function Result({ done: { cookies, passwords, history, extensions } }: { done: Done }) {
  const { t } = useI18n()
  const line = (name: string, why: BrowserImportFail) => `${name}: ${t(`browser.importFail.${why}`)}`
  return (
    <div role="status">
      {cookies &&
        ('failed' in cookies ? (
          <p className="bad">{line(t('browser.importCookies'), cookies.failed)}</p>
        ) : (
          <p>
            {[
              t('browser.importCookiesDone', { n: cookies.imported }),
              cookies.skipped && t('browser.importSkipped', { n: cookies.skipped }),
              cookies.locked && t('browser.importLocked', { n: cookies.locked }),
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        ))}
      {passwords &&
        ('failed' in passwords ? (
          <p className="bad">{line(t('passwords'), passwords.failed)}</p>
        ) : (
          <p>{mergeText(passwords, t)}</p>
        ))}
      {history &&
        ('failed' in history ? (
          <p className="bad">{line(t('browser.importHistory'), history.failed)}</p>
        ) : (
          <p>{t('browser.importHistoryDone', { n: history.imported })}</p>
        ))}
      {extensions &&
        (extensions.ok ? (
          <>
            <p>
              {extensions.installed.length
                ? t('browser.importExtensionsDone', { names: extensions.installed.join(', ') })
                : !extensions.already && t('browser.importExtensionsNone')}{' '}
              {extensions.already > 0 && t('browser.importExtensionsAlready', { n: extensions.already })}
            </p>
            {extensions.skipped.map((x) => (
              <p key={x.id}>
                {x.name}: {x.reason}
              </p>
            ))}
          </>
        ) : (
          <p className="bad">
            {t('extensions')}: {failText(extensions, t)}
          </p>
        ))}
    </div>
  )
}
