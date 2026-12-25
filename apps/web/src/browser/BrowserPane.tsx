import { ExpandIcon } from '../theme/icons.js'
import { useEffect, useRef } from 'react'
import { usePitter, type BrowserTab, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { AddressBar, browserErrorText, isBlank } from './AddressBar.js'
import { usePick } from './usePick.js'
import { usePlacedPage } from './usePlacedPage.js'

/** ⌘R: 보던 것이 브라우저 탭이면 그 페이지만 다시 읽는다. 에이전트 공간은 보기만 하므로 그대로 둔다. Pitter 화면을 다시 읽으면 열린 탭이 사라진다. */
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

/** Chromium ERR_BLOCKED_BY_CLIENT: Pitter가 막은 주소. */
const BLOCKED = -20
const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/

/** 내 브라우저 탭(시안 4.3절). 페이지는 데스크톱 앱이 이 칸 위에 그리고, 여기서는 자리를 알린다. */
export function BrowserPane({ store, tab, active }: { store: PitterStore; tab: BrowserTab; active: boolean }) {
  const { t } = useI18n()
  const beside = usePitter(store, (s) => s.browserBeside?.browser === tab.id)
  const { pageId } = tab
  const api = store.client.browser
  const page = usePitter(store, (s) => s.browserPages[pageId])
  const hosts = usePitter(store, (s) => s.hosts)
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const login = usePitter(store, (s) => s.browserLogin)
  const blank = isBlank(page)
  const show = active && !!page && !page.error && !page.sleeping && !blank
  const { area, still } = usePlacedPage(pageId, show)
  const pick = usePick(store, pageId, show)
  const tell = (e: unknown) => store.notify(new Error(browserErrorText(e, t)))

  // 앱 재시작과 메모리 절약으로 잠든 탭은 선택할 때마다 한 번만 깨운다.
  const woke = useRef(false)
  const sleeping = active && page?.sleeping === true
  useEffect(() => {
    if (!sleeping) {
      woke.current = false
      return
    }
    if (woke.current) return
    woke.current = true
    void api.reload(pageId).catch(tell)
  })

  if (!page) return null
  const local = LOOPBACK.test(URL.parse(page.url)?.hostname ?? '')
  const host = hosts.find((h) => h.id === selected?.hostId)
  return (
    <div
      data-active-pane={active || undefined}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12 }}
    >
      <AddressBar api={api} page={page} active={active}>
        {beside && (
          <button
            aria-label={t('link.collapse')}
            title={t('link.collapse')}
            onClick={() => {
              store.activate(tab.id)
              store.collapseBrowser()
            }}
          >
            <ExpandIcon size={14} />
          </button>
        )}
        {pick.button}
      </AddressBar>
      {pick.below}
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
      {local && host && !host.isLocal && (
        <div role="note" style={{ padding: '6px 10px 0', fontSize: 12, color: 'var(--muted)' }}>
          {t('browser.localhost', { host: host.name })}
        </div>
      )}
      <div
        ref={area}
        data-rect="page"
        style={{
          flex: 1,
          minHeight: 0,
          marginTop: 10,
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
            <span className={page.error.code === BLOCKED ? undefined : 'mono'} style={{ fontSize: 12 }}>
              {page.error.code === BLOCKED ? t('browser.blockedPage') : page.error.text}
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
          </>
        ) : blank ? (
          <>
            <span>{t('browser.blank')}</span>
            <span style={{ fontSize: 12 }}>{t('browser.loginNote')}</span>
          </>
        ) : null}
        {show && still && (
          <img
            data-still
            alt=""
            src={still}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
          />
        )}
      </div>
    </div>
  )
}
