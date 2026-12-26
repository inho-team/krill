import {
  DEFAULT_PROFILE,
  type BrowserImportDone,
  type BrowserImportFail,
  type BrowserImportSite,
  type BrowserImportSource,
  type BrowserProfile,
  type ExtensionImported,
} from '@pitter/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n, serverText } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'
import { BarButton, browserErrorText } from './AddressBar.js'
import { failText } from './extensions/useExtensions.js'
import { mergeText } from './PasswordsDialog.js'
import { ProfileOptions } from './ProfilesDialog.js'
import './browser.css'

type Done = BrowserImportDone & { extensions?: ExtensionImported }
type Want = Record<'cookies' | 'history' | 'passwords' | 'extensions', boolean>
type Work = { source: string; from: string; into: string }

/** The desktop app downloads extensions from the web store, then asks for their permissions all at once. */
const importExtensions = ({ source, from, into }: Work): Promise<ExtensionImported> =>
  window
    .pitter!.extensions!.act({ do: 'import', profile: into, source, from })
    .catch((e: unknown) => ({ ok: false, why: 'other', error: String(e) }))

/** What the chosen browser supports, and what will actually be imported. */
function reach(source: BrowserImportSource | undefined, want: Want, uses: boolean) {
  const chromium = !!source && !['safari', 'firefox'].includes(source.id)
  /** Only Chromium passwords can be decrypted, and only the Mac app has a place to store them. */
  const canPasswords = chromium && !!window.pitter?.passwords
  const canExtensions = chromium && uses
  const withPasswords = want.passwords && canPasswords
  const withExtensions = want.extensions && canExtensions
  return {
    canPasswords,
    canExtensions,
    withPasswords,
    withExtensions,
    some: want.cookies || want.history || withPasswords || withExtensions,
    /** The decryption key is in the keychain, so the Mac may ask. */
    keychain: chromium && (want.cookies || withPasswords),
  }
}

/** Imports cookies, passwords, history and extensions from other browsers on this Mac into my profile. */
export function ImportDialog({
  api,
  profiles,
  into: first = DEFAULT_PROFILE,
  onClose,
}: {
  api: PitterClient['browser']
  profiles: BrowserProfile[]
  /** The current tab's profile. */
  into?: string | undefined
  onClose(): void
}) {
  const { t } = useI18n()
  const [sources, setSources] = useState<BrowserImportSource[]>()
  const [sourceId, setSourceId] = useState('')
  const [profileId, setProfileId] = useState('')
  const [into, setInto] = useState(first)
  const [want, setWant] = useState<Want>({ cookies: true, history: true, passwords: false, extensions: false })
  const { cookies, history } = want
  /** Whether the target profile uses extensions. Absent if this app cannot run them. */
  const [uses, setUses] = useState<{ profile: string; on: boolean }>()
  /** All sites when absent. */
  const [picked, setPicked] = useState<Set<string>>()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Done>()
  const [failed, setFailed] = useState<string>()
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
  const { canPasswords, canExtensions, withPasswords, withExtensions, some, keychain } = reach(source, want, !!uses)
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
  const bring = async (): Promise<Done> => {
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
    // Turning on extensions changes the profile's session, so it happens after all cookies are imported.
    return { ...got, extensions: await importExtensions({ source: sourceId, from: profileId, into }) }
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
          <SourceFields
            sources={sources!}
            source={source}
            profileId={profileId}
            busy={busy}
            onSource={(id) => {
              setSourceId(id)
              setProfileId(sources!.find((s) => s.id === id)?.profiles[0]?.id ?? '')
              reset()
            }}
            onProfile={(id) => {
              setProfileId(id)
              reset()
            }}
          />
        )}
        <label className="browser-permission">
          <span>{t('browser.importInto')}</span>
          <select value={into} disabled={busy} onChange={(e) => setInto(e.target.value)}>
            <ProfileOptions profiles={profiles} />
          </select>
        </label>
        {source && (
          <Wants
            want={want}
            onWant={(p) => setWant((w) => ({ ...w, ...p }))}
            busy={busy}
            canPasswords={canPasswords}
            canExtensions={canExtensions}
            extensionsOff={uses?.profile === into && !uses.on}
          >
            {cookies && (
              <CookieSites
                key={`${sourceId} ${profileId}`}
                load={() => api.importSites(sourceId, profileId)}
                picked={picked}
                busy={busy}
                onPick={setPicked}
              />
            )}
            {keychain && <p>{t('browser.importKeychain', { name: source.name })}</p>}
          </Wants>
        )}
        {failed && (
          <p role="alert" className="bad">
            {failed}
          </p>
        )}
        {done && <Result done={done} />}
        <ImportFooter
          busy={busy}
          ready={some && !(cookies && picked?.size === 0)}
          onFile={(f) => run(f.text().then((text) => api.importFile(text, into)))}
          onImport={source && (() => run(bring()))}
        />
      </div>
    </div>
  )
}

function ImportFooter({
  busy,
  ready,
  onFile,
  onImport,
}: {
  busy: boolean
  ready: boolean
  onFile(file: File): void
  /** Absent when there is no browser to import from. */
  onImport: (() => void) | undefined
}) {
  const { t } = useI18n()
  const file = useRef<HTMLInputElement>(null)
  return (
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
          if (f) onFile(f)
        }}
      />
      <button type="button" disabled={busy} onClick={() => file.current?.click()}>
        {t('browser.importFile')}
      </button>
      {onImport && (
        <button type="button" disabled={busy || !ready} onClick={onImport}>
          {t(busy ? 'browser.importing' : 'browser.importDo')}
        </button>
      )}
    </footer>
  )
}

/** Chooses what to import. Unavailable items are not shown. */
function Wants({
  want,
  onWant,
  busy,
  canPasswords,
  canExtensions,
  extensionsOff,
  children,
}: {
  want: Want
  onWant(p: Partial<Want>): void
  busy: boolean
  canPasswords: boolean
  canExtensions: boolean
  /** The target profile does not use extensions yet. */
  extensionsOff: boolean
  /** What to show below cookies. */
  children: ReactNode
}) {
  const { t } = useI18n()
  const check = (key: keyof Want, label: string) => (
    <Check label={label} on={want[key]} busy={busy} onChange={(on) => onWant({ [key]: on })} />
  )
  return (
    <>
      {check('history', t('browser.importHistory'))}
      {canPasswords && check('passwords', t('passwords'))}
      {canExtensions && check('extensions', t('extensions'))}
      {canExtensions && want.extensions && <ExtensionNotes off={extensionsOff} />}
      {check('cookies', t('browser.importCookies'))}
      {children}
    </>
  )
}

function ExtensionNotes({ off }: { off: boolean }) {
  const { t } = useI18n()
  return (
    <>
      <p>{t('browser.importExtensionsNote')}</p>
      {off && <p>{t('extensions.diskNote')}</p>}
    </>
  )
}

function Check(p: { label: string; on: boolean; busy: boolean; onChange(on: boolean): void }) {
  return (
    <label className="browser-permission">
      <span>{p.label}</span>
      <input type="checkbox" checked={p.on} disabled={p.busy} onChange={(e) => p.onChange(e.target.checked)} />
    </label>
  )
}

function SourceFields({
  sources,
  source,
  profileId,
  busy,
  onSource,
  onProfile,
}: {
  sources: BrowserImportSource[]
  source: BrowserImportSource
  profileId: string
  busy: boolean
  onSource(id: string): void
  onProfile(id: string): void
}) {
  const { t } = useI18n()
  return (
    <>
      <label className="browser-permission">
        <span>{t('browser.importFrom')}</span>
        <select value={source.id} disabled={busy} onChange={(e) => onSource(e.target.value)}>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {source.profiles.length > 1 && (
        <label className="browser-permission">
          <span>{t('browser.importProfile')}</span>
          <select value={profileId} disabled={busy} onChange={(e) => onProfile(e.target.value)}>
            {source.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.account ? `${p.name} (${p.account})` : p.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

/** Whether to import cookies from all sites or only chosen ones. Without picked, all sites. */
function CookieSites({
  load,
  picked,
  busy,
  onPick,
}: {
  load: Parameters<typeof SitePicker>[0]['load']
  picked: Set<string> | undefined
  busy: boolean
  onPick(next: Set<string> | undefined): void
}) {
  const { t } = useI18n()
  return (
    <>
      <label className="browser-permission">
        <span>{t('browser.importSites')}</span>
        <select
          value={picked ? 'some' : 'all'}
          disabled={busy}
          onChange={(e) => onPick(e.target.value === 'some' ? new Set() : undefined)}
        >
          <option value="all">{t('browser.importSitesAll')}</option>
          <option value="some">{t('browser.importSitesSome')}</option>
        </select>
      </label>
      {picked && <SitePicker load={load} picked={picked} onPick={onPick} />}
    </>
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
                {x.name}: {serverText(x.reason)}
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
