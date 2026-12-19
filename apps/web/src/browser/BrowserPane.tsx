import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ApiFailure } from '../api/client.js'
import { useKrill, type BrowserTab, type KrillStore } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { BackIcon, RefreshIcon } from '../theme/icons.js'
import { useCovered } from './cover.js'

/** 브라우저 요청이 실패한 이유를 화면 언어로 바꾼다. 모르는 오류는 서버 문구를 그대로 쓴다. */
export function browserErrorText(e: unknown, t: Translate): string {
  if (e instanceof ApiFailure)
    switch (e.error.code) {
      case 'bad_url':
      case 'bad_request':
        return t('browser.error.badUrl')
      case 'blocked_url':
        return t('browser.error.blockedUrl')
      case 'limit_reached':
        return t('browser.error.limit')
      case 'page_closed':
        return t('browser.error.closed')
      case 'browser_unavailable':
        return t('browser.desktopOnly')
    }
  return e instanceof Error ? e.message : String(e)
}

/** ⌘R: 보던 것이 브라우저 탭이면 그 페이지만 다시 읽는다. 에이전트 공간은 보기만 하므로 그대로 둔다. krill 화면을 다시 읽으면 열린 탭이 사라진다. */
export function reloadActive(store: KrillStore, reloadApp: () => void): void {
  const { tabs, activeTabId, browserPages } = store.get()
  const tab = tabs.find((t) => t.id === activeTabId)
  if (tab?.kind === 'space') return
  if (tab?.kind !== 'browser') return reloadApp()
  const page = browserPages[tab.pageId]
  if (!page || (page.url === 'about:blank' && !page.openerId)) return
  const { browser } = store.client
  void (page.error ? browser.navigate(page.id, page.url) : browser.reload(page.id)).catch(store.notify)
}

/** 정지 화면을 찍는 데 너무 오래 걸리면 기다리지 않는다. 그동안 메뉴가 페이지 뒤에 가려진다. */
const CAPTURE_LIMIT_MS = 300
/** Chromium ERR_BLOCKED_BY_CLIENT: krill이 막은 주소. */
const BLOCKED = -20
const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/

/** 내 브라우저 탭(시안 4.3절). 페이지는 데스크톱 앱이 이 칸 위에 그리고, 여기서는 자리를 알린다. */
export function BrowserPane({ store, tab, active }: { store: KrillStore; tab: BrowserTab; active: boolean }) {
  const { t } = useI18n()
  const { pageId } = tab
  const api = store.client.browser
  const page = useKrill(store, (s) => s.browserPages[pageId])
  const hosts = useKrill(store, (s) => s.hosts)
  const selected = useKrill(store, (s) => s.selectedWorktree)
  const [draft, setDraft] = useState<string>()
  const [failed, setFailed] = useState<string>()
  const [still, setStill] = useState<string>()
  const area = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  // 주소 없이 연 새 창은 연 쪽이 내용을 채우므로 빈 탭으로 보지 않는다.
  const blank = page?.url === 'about:blank' && !page.openerId
  const show = active && !!page && !page.error && !page.sleeping && !blank
  const covered = useCovered(area, show)
  const placed = show && !(covered && still !== undefined)

  const run = (p: Promise<unknown>) => {
    setFailed(undefined)
    return p.catch((e: unknown) => {
      setFailed(browserErrorText(e, t))
      throw e
    })
  }

  // 겹치는 것이 열리면 정지 화면을 먼저 찍고 페이지를 뗀다.
  useEffect(() => {
    if (!covered) return
    let off = false
    const shot = window.krill?.browser?.capture(pageId) ?? Promise.resolve('')
    const limit = new Promise<string>((r) => setTimeout(r, CAPTURE_LIMIT_MS, ''))
    void Promise.race([shot.catch(() => ''), limit]).then((url) => !off && setStill(url))
    return () => {
      off = true
      setStill(undefined)
    }
  }, [covered, pageId])

  useLayoutEffect(() => {
    const el = area.current
    const bridge = window.krill?.browser
    if (!placed || !el || !bridge) return
    const place = () => {
      const { x, y, width, height } = el.getBoundingClientRect()
      bridge.place(pageId, { x, y, width, height })
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(el)
    window.addEventListener('resize', place)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', place)
      bridge.place(pageId, null)
    }
  }, [placed, pageId])

  // 앱을 다시 켠 뒤 처음 볼 때 연다.
  const woke = useRef(false)
  const sleeping = active && page?.sleeping === true
  useEffect(() => {
    if (!sleeping || woke.current) return
    woke.current = true
    void run(api.reload(pageId)).catch(() => {})
  })

  useEffect(() => {
    if (active && blank) input.current?.focus()
  }, [active, blank])

  if (!page) return null
  const address = draft ?? (blank ? '' : page.url)
  const local = LOOPBACK.test(URL.parse(page.url)?.hostname ?? '')
  const host = hosts.find((h) => h.id === selected?.hostId)
  const go = (url: string) =>
    void run(api.navigate(pageId, url)).then(
      () => setDraft(undefined),
      () => {},
    )

  return (
    <div
      data-active-pane={active || undefined}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12 }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (address.trim()) go(address)
        }}
        style={{
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          border: '1px solid var(--line2)',
          borderRadius: 8,
          background: 'var(--surface)',
        }}
      >
        <BarButton
          label={t('browser.back')}
          disabled={!page.canGoBack}
          onClick={() => void run(api.back(pageId)).catch(() => {})}
        >
          <BackIcon size={15} />
        </BarButton>
        <BarButton
          label={t('browser.reload')}
          disabled={blank}
          busy={page.loading && !blank}
          onClick={() => void run(api.reload(pageId)).catch(() => {})}
        >
          <RefreshIcon size={14} />
        </BarButton>
        <input
          ref={input}
          aria-label={t('browser.address')}
          placeholder={t('browser.placeholder')}
          className="mono"
          spellCheck={false}
          autoCapitalize="off"
          value={address}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          // 페이지로 돌아간 뒤에는 적다 만 글이 아니라 지금 보는 주소를 보인다.
          onBlur={() => {
            setDraft(undefined)
            setFailed(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            setDraft(undefined)
            setFailed(undefined)
          }}
          style={{
            flex: 1,
            minWidth: 0,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            fontSize: 12,
            color: 'var(--text4)',
          }}
        />
      </form>
      {failed && (
        <div role="alert" style={{ padding: '6px 10px 0', fontSize: 12, color: 'var(--redtext)' }}>
          {failed}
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
              onClick={() => go(page.url)}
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

function BarButton(p: { label: string; disabled: boolean; busy?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={p.label}
      title={p.label}
      aria-busy={p.busy}
      disabled={p.disabled}
      onClick={p.onClick}
      style={{
        width: 22,
        height: 22,
        flex: 'none',
        borderRadius: 5,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: p.busy ? 'var(--accent)' : 'var(--muted)',
        opacity: p.disabled ? 0.45 : 1,
      }}
    >
      {p.children}
    </button>
  )
}
