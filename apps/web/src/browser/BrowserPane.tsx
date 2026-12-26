import { groupIds } from '../chrome/tab-groups.js'
import { DEVICE_UNREACHABLE, isLoopbackHost, pageKey, type BrowserAct } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { browserTabId, placeOf, usePitter, type BrowserTab, type PitterStore } from '../api/store.js'
import { ExpandIcon } from '../theme/icons.js'
import { useI18n } from '../i18n/index.js'
import { AddressBar, browserErrorText, isBlank } from './AddressBar.js'
import { BrowserMenu, DownloadsButton } from './BrowserTools.js'
import { DocDrop, DocStrip } from './Docs.js'
import { DevToolsSplit } from './DevToolsDock.js'
import { FindBar } from './FindBar.js'
import { HistoryDialog } from './HistoryDialog.js'
import { ImportDialog } from './ImportDialog.js'
import { LentTab } from './LentTab.js'
import { NewTabPage } from './NewTabPage.js'
import { PageAskBar } from './PageAskBar.js'
import { PasskeyBar } from './PasskeyBar.js'
import { PasswordsDialog } from './PasswordsDialog.js'
import { ProfilesDialog, profileName } from './ProfilesDialog.js'
import { SaveLoginBar, useSaveOffer } from './SaveLoginBar.js'
import { SiteSettings } from './SiteSettings.js'
import { ExtensionButtons } from './extensions/ExtensionButtons.js'
import { ExtensionPanelSplit } from './extensions/ExtensionPanelSplit.js'
import { ExtensionsDialog } from './extensions/ExtensionsDialog.js'
import { useBar, usePanel } from './extensions/useExtensions.js'
import { usePageVoice } from './usePageVoice.js'
import { usePick } from './usePick.js'
import { usePlacedPage } from './usePlacedPage.js'

/** ⌘R: when a browser tab is being viewed, reloads only that page. Agent spaces are view-only and stay as they are. Reloading the Pitter screen would lose the open tabs. */
export function reloadActive(store: PitterStore, reloadApp: () => void): void {
  const { tabs, activeTabId, browserPages } = store.get()
  const tab = tabs.find((t) => t.id === activeTabId)
  if (tab?.kind === 'space') return
  if (tab?.kind !== 'browser') return reloadApp()
  const page = browserPages[tab.pageId]
  if (!page || (page.url === 'about:blank' && !page.openerId)) return
  const { browser } = store.client
  void (page.error ? browser.navigate(page.id, page.url) : browser.reload(page.id)).catch(store.notify)
}

/** Chromium ERR_BLOCKED_BY_CLIENT: an address blocked by Pitter. */
const BLOCKED = -20
/** A dev server that is off (ERR_CONNECTION_REFUSED). Reopens by itself when it comes up. */
const REFUSED = -102
const RETRY_MS = 3000

/** My browser tab (mockup section 4.3). The desktop app draws the page over this pane; this only reports the position. */
export function BrowserPane({
  store,
  tab,
  active,
  focused = active,
}: {
  store: PitterStore
  tab: BrowserTab
  /** Whether it is visible on screen. With split tab groups, several tabs are visible together. */
  active: boolean
  /** Whether, among the visible ones, this is the group in use. Only this tab receives shortcuts. */
  focused?: boolean
}) {
  const { t } = useI18n()
  const beside = usePitter(store, (s) => groupIds(s.groups).length === 2)
  const { pageId } = tab
  const api = store.client.browser
  const page = usePitter(store, (s) => s.browserPages[pageId])
  const hosts = usePitter(store, (s) => s.hosts)
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const login = usePitter(store, (s) => s.browserLogin)
  const blank = isBlank(page)
  const show = active && !!page && !page.error && !page.sleeping && !page.remote && !blank
  const { area, still } = usePlacedPage(pageId, show)
  const pick = usePick(store, pageId, show)
  const voice = usePageVoice(store, pageId, show)
  const tell = (e: unknown) => store.notify(new Error(browserErrorText(e, t)))

  // Opens when viewed again after an app restart, or after being unloaded from memory for not being viewed.
  const woke = useRef(false)
  const sleeping = active && page?.sleeping === true
  useEffect(() => {
    if (!sleeping) woke.current = false
    if (!sleeping || woke.current) return
    woke.current = true
    void api.reload(pageId).catch(tell)
  })

  const downloads = usePitter(store, (s) => s.browserDownloads)
  const search = usePitter(store, (s) => s.browserSearch)
  /** Closed when 0. Raising it gives focus again. */
  const [finding, setFinding] = useState(0)
  const [addressing, setAddressing] = useState(0)
  const [history, setHistory] = useState(false)
  const [settings, setSettings] = useState(false)
  const prefs = usePitter(store, (s) => s.browserPrefs)
  const profiles = usePitter(store, (s) => s.browserProfiles)
  const [managing, setManaging] = useState(false)
  const [importing, setImporting] = useState(false)
  const passwords = window.pitter?.passwords
  const [vault, setVault] = useState(false)
  const offer = useSaveOffer(passwords, pageId)
  const extensions = window.pitter?.extensions
  const [extending, setExtending] = useState(false)
  const bar = useBar(extensions, pageId, active, `${page?.url} ${page?.loading} ${page?.sleeping} ${page?.profile}`)
  const panel = usePanel(extensions, pageId, active)
  const place = managing ? placeOf(store.get()) : undefined
  const pages = usePitter(store, (s) => s.browserPages)
  /** The hovered link. */
  const [link, setLink] = useState('')
  useEffect(() => {
    if (!active) return
    const off = window.pitter?.browser?.onHover?.((id, url) => id === pageId && setLink(url))
    return () => {
      off?.()
      setLink('')
    }
  }, [active, pageId])
  useEffect(() => {
    if (!active) return
    return passwords?.onUnfilled((id) => id === pageId && store.notify(new Error(t('passwords.unfilled'))))
  }, [active, pageId, passwords, store, t])
  const act = (a: BrowserAct) => void api.act(pageId, a).catch(tell)
  const open = (key: 'find' | 'address' | 'history' | 'pick' | 'copy') => {
    if (key === 'pick' || key === 'copy') return pick.start(key === 'pick' ? 'note' : 'copy')
    if (key === 'address') setAddressing((n) => n + 1)
    else if (key === 'history') setHistory(true)
    else if (show) setFinding((n) => n + 1)
  }
  const latest = useRef({ act, open })
  useEffect(() => {
    latest.current = { act, open }
  })
  // Shortcuts pressed while viewing the page are forwarded by the app; those pressed while this pane has focus are received here.
  useEffect(() => {
    if (!focused) return
    const off = window.pitter?.onCommand?.((cmd) => {
      if (cmd === 'browser-find') latest.current.open('find')
      if (cmd === 'browser-address') latest.current.open('address')
      if (cmd === 'browser-history') latest.current.open('history')
      if (cmd === 'browser-pick') latest.current.open('pick')
      if (cmd === 'browser-copy') latest.current.open('copy')
    })
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as Element | null
      if (e.defaultPrevented || (at !== document.body && !at?.closest?.('[data-active-pane]'))) return
      const key = pageKey(
        { code: e.code, meta: e.metaKey, control: e.ctrlKey, alt: e.altKey, shift: e.shiftKey },
        navigator.platform.startsWith('Mac'),
      )
      if (!key) return
      e.preventDefault()
      const { act, open } = latest.current
      if (key === 'find' || key === 'address' || key === 'history' || key === 'pick') open(key)
      else if (key === 'back') void api.back(pageId).catch(() => {})
      else if (key === 'zoomIn') act({ do: 'zoom', to: 'in' })
      else if (key === 'zoomOut') act({ do: 'zoom', to: 'out' })
      else if (key === 'zoomReset') act({ do: 'zoom', to: 'reset' })
      else act({ do: key })
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off?.()
      window.removeEventListener('keydown', onKey)
    }
  }, [focused, api, pageId])

  const local = isLoopbackHost(URL.parse(page?.url ?? '')?.hostname ?? '')
  const retry =
    active && local && (page?.error?.code === REFUSED || page?.error?.code === DEVICE_UNREACHABLE) && !page.loading
      ? page.url
      : undefined
  useEffect(() => {
    if (!retry) return
    const timer = setInterval(() => void api.navigate(pageId, retry).catch(() => {}), RETRY_MS)
    return () => clearInterval(timer)
  }, [api, pageId, retry])

  if (!page) return null
  if (page.remote) return <LentTab page={page} reclaim={() => api.reclaim(pageId).catch(tell)} />
  const host = hosts.find((h) => h.id === selected?.hostId)
  /** The other device that opens localhost. Its name is unknown if it was unregistered. */
  const via = page.via && (hosts.find((h) => h.id === page.via)?.name ?? t('browser.viaGone'))
  const elsewhere = local && !page.via && host && !host.isLocal ? host : undefined
  return (
    <div
      data-active-pane={focused || undefined}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12 }}
    >
      <AddressBar
        api={api}
        page={page}
        active={focused}
        history={search}
        focus={addressing}
        link={link}
        open={pages}
        host={selected?.hostId}
        onSwitch={(id) => store.activate(browserTabId(id))}
      >
        {beside && (
          <button
            aria-label={t('link.collapse')}
            title={t('link.collapse')}
            onClick={() => {
              store.fillWith(tab.id)
            }}
          >
            <ExpandIcon size={14} />
          </button>
        )}
        {via && (
          <span className="browser-chip" title={t('browser.via', { host: via })}>
            {via}
          </span>
        )}
        {page.profile && (
          <button type="button" className="browser-chip" onClick={() => setManaging(true)}>
            {profileName(profiles, page.profile, t)}
          </button>
        )}
        {pick.button}
        {voice.button}
        {extensions && bar && (
          <ExtensionButtons
            api={extensions}
            pageId={pageId}
            bar={bar}
            onManage={() => setExtending(true)}
            onFail={(text) => store.notify(new Error(text))}
          />
        )}
        <DownloadsButton api={api} list={downloads} />
        <BrowserMenu
          page={page}
          {...(via && local ? { onHere: () => act({ do: 'via', host: null }) } : {})}
          search={search}
          act={act}
          onFind={() => open('find')}
          onHistory={() => open('history')}
          prefs={prefs}
          onPrefs={(p) => void api.setPrefs(p).catch(tell)}
          onSettings={() => setSettings(true)}
          profiles={profiles}
          onProfile={(id) => void api.switchProfile(pageId, id).catch(tell)}
          onProfiles={() => setManaging(true)}
          onImport={() => setImporting(true)}
          {...(passwords ? { onPasswords: () => setVault(true) } : {})}
          {...(extensions ? { onExtensions: () => setExtending(true) } : {})}
          onSearch={(engine) => void api.setSearch(engine).catch(tell)}
        />
      </AddressBar>
      {finding > 0 && show && (
        <FindBar api={api} pageId={pageId} url={page.url} focus={finding} onClose={() => setFinding(0)} />
      )}
      {page.blocked && (
        <div role="status" className="browser-strip">
          <span className="browser-clip" title={page.blocked} style={{ flex: 1 }}>
            {t('browser.popupBlocked', { host: URL.parse(page.blocked)?.host ?? page.blocked })}
          </span>
          <button type="button" className="text" onClick={() => act({ do: 'popup', open: true })}>
            {t('browser.popupOpen')}
          </button>
          <button type="button" className="text" onClick={() => act({ do: 'popup', open: false })}>
            {t('browser.popupDismiss')}
          </button>
        </div>
      )}
      {page.doc?.problem && <DocStrip problem={page.doc.problem} act={act} />}
      {page.prompt && <PageAskBar key={page.prompt.id} ask={page.prompt} act={act} />}
      <PasskeyBar page={page} act={act} />
      {offer && passwords && (
        <SaveLoginBar key={offer.id} api={passwords} offer={offer} onFail={(text) => store.notify(new Error(text))} />
      )}
      {vault && passwords && (
        <PasswordsDialog api={passwords} profiles={profiles} profile={page.profile} onClose={() => setVault(false)} />
      )}
      {extending && extensions && (
        <ExtensionsDialog
          api={extensions}
          profiles={profiles}
          profile={page.profile}
          onClose={() => setExtending(false)}
        />
      )}
      {settings && <SiteSettings api={api} url={page.url} profile={page.profile} onClose={() => setSettings(false)} />}
      {managing && (
        <ProfilesDialog
          api={api}
          profiles={profiles}
          prefs={prefs}
          project={place?.project}
          onClose={() => setManaging(false)}
        />
      )}
      {importing && (
        <ImportDialog api={api} profiles={profiles} into={page.profile} onClose={() => setImporting(false)} />
      )}
      {history && (
        <HistoryDialog
          api={api}
          onClose={() => setHistory(false)}
          onOpen={(url) => {
            setHistory(false)
            void api.navigate(pageId, url, false, selected?.hostId).catch(tell)
          }}
        />
      )}
      {pick.below}
      {voice.below}
      {login && (
        <div role="note" style={{ padding: '6px 10px 0', fontSize: 12, color: 'var(--muted)' }}>
          {t(login === 'locked' ? 'browser.loginLocked' : 'browser.loginOff')}
          {login === 'off' && (
            <button
              onClick={() => void api.resetLogin().catch(tell)}
              style={{ marginLeft: 8, color: 'var(--text)', textDecoration: 'underline' }}
            >
              {t('browser.loginReset')}
            </button>
          )}
        </div>
      )}
      {elsewhere && (
        <div role="note" className="browser-strip">
          <span className="browser-clip" style={{ flex: 1 }}>
            {t('browser.localhost', { host: elsewhere.name })}
          </span>
          <button type="button" className="text" onClick={() => act({ do: 'via', host: elsewhere.id })}>
            {t('browser.viaOpen', { host: elsewhere.name })}
          </button>
        </div>
      )}
      <ExtensionPanelSplit api={extensions} panel={panel} show={active}>
        <DevToolsSplit pageId={pageId} open={page.devtools === true} show={active} act={act}>
          <div
            ref={area}
            data-rect="page"
            style={{
              flex: 1,
              minWidth: 0,
              position: 'relative',
              overflow: 'hidden',
              borderRadius: 8,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              color: 'var(--muted)',
            }}
          >
            {page.error ? (
              <>
                <span style={{ fontSize: 14, color: 'var(--text)' }}>{t('browser.failed')}</span>
                <span
                  className={page.error.code === BLOCKED || page.error.code === DEVICE_UNREACHABLE ? undefined : 'mono'}
                  style={{ fontSize: 12 }}
                >
                  {page.error.code === BLOCKED
                    ? t(via ? 'browser.viaBlocked' : 'browser.blockedPage')
                    : page.error.code === DEVICE_UNREACHABLE && via
                      ? t('browser.viaDown', { host: via })
                      : page.error.text}
                </span>
                <button
                  onClick={() => void api.navigate(pageId, page.url).catch(tell)}
                  style={{
                    height: 32,
                    padding: '0 14px',
                    marginTop: 4,
                    borderRadius: 8,
                    border: '1px solid var(--line2)',
                    color: 'var(--text)',
                  }}
                >
                  {t('browser.retry')}
                </button>
                {retry && <span style={{ fontSize: 12 }}>{t('browser.retrying')}</span>}
                {page.trustable && (
                  <button
                    onClick={() => act({ do: 'trust' })}
                    style={{ height: 28, fontSize: 12, color: 'var(--text)', textDecoration: 'underline' }}
                  >
                    {t('browser.trust')}
                  </button>
                )}
              </>
            ) : blank ? (
              <NewTabPage
                store={store}
                onOpen={(url, at) => void api.navigate(pageId, url, false, at ?? selected?.hostId).catch(tell)}
              />
            ) : null}
            {pick.over}
            <DocDrop store={store} active={active} />
            {show && still && (
              <img
                data-still
                alt=""
                src={still}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
              />
            )}
          </div>
        </DevToolsSplit>
      </ExtensionPanelSplit>
    </div>
  )
}
