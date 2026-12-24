import type { BrowserPage, BrowserVisit } from '@pitter/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { BackIcon, CloseIcon, ForwardIcon, RefreshIcon } from '../theme/icons.js'
import './browser.css'

const SUGGEST_MS = 80
const SUGGESTIONS = 7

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
      case 'space_closed':
        return t('space.error.closed')
      case 'request_gone':
        return t('space.error.gone')
      case 'session_gone':
        return t('pick.error.gone')
      case 'no_images':
        return t('pick.error.noImages')
      case 'elsewhere':
        return t('space.takeHereFirst')
      case 'browser_unavailable':
        return t('browser.desktopOnly')
    }
  return e instanceof Error ? e.message : String(e)
}

/** 빈 새 탭. 주소 없이 연 새 창은 연 쪽이 내용을 채우므로 빈 탭으로 보지 않는다. */
export const isBlank = (page: BrowserPage | undefined) => page?.url === 'about:blank' && !page.openerId

/** 뒤로, 새로고침, 주소 줄. 빈 탭을 보고 있으면 주소 줄에 초점을 준다. */
export function AddressBar({
  api,
  page,
  active,
  history = false,
  focus = 0,
  link = '',
  open,
  onSwitch,
  children,
}: {
  api: PitterClient['browser']
  page: BrowserPage
  active: boolean
  /** 적는 동안 방문 기록에서 찾아 보인다. 내 탭에서만 쓴다. */
  history?: boolean
  /** 바뀌면 주소 칸에 초점을 준다. */
  focus?: number
  /** 페이지에서 마우스를 올린 링크. 적는 중이 아니면 주소 대신 보인다. */
  link?: string
  /** 열린 탭. 찾은 주소가 이미 열려 있으면 그 탭으로 갈 수 있다. */
  open?: Record<string, BrowserPage>
  onSwitch?(pageId: string): void
  children?: ReactNode
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<string>()
  const [failed, setFailed] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const blank = isBlank(page)
  const pageId = page.id
  const address = draft ?? (blank ? '' : page.url)

  useEffect(() => {
    if (active && blank) input.current?.focus()
  }, [active, blank])
  useEffect(() => {
    if (focus) input.current?.focus()
  }, [focus])

  const [visits, setVisits] = useState<BrowserVisit[]>([])
  /** 고른 줄. -1이면 적은 글 그대로다. */
  const [picked, setPicked] = useState(-1)
  /** Tab으로 고른 줄의 단추에 갔다. 초점은 주소 칸에 남는다. */
  const [onButton, setOnButton] = useState(false)
  const [focused, setFocused] = useState(false)
  const typing = history && draft !== undefined && draft.trim() !== ''
  useEffect(() => {
    if (!typing) return
    let off = false
    const timer = setTimeout(
      () =>
        void api.history(draft.trim(), SUGGESTIONS).then(
          (v) => !off && setVisits(v),
          () => {},
        ),
      SUGGEST_MS,
    )
    return () => {
      off = true
      clearTimeout(timer)
    }
  }, [api, draft, typing])
  const rows = typing ? visits : []
  const opened = (url: string) =>
    onSwitch && Object.values(open ?? {}).find((p) => p.id !== pageId && p.url === url)?.id
  const drop = () => {
    setDraft(undefined)
    setVisits([])
    setPicked(-1)
    setOnButton(false)
  }

  const run = (p: Promise<unknown>, done = () => {}) => {
    setFailed(undefined)
    void p.then(done, (e: unknown) => setFailed(browserErrorText(e, t)))
  }
  const go = (url: string, typed = true) => {
    setVisits([])
    setPicked(-1)
    run(api.navigate(pageId, url, typed), () => setDraft(undefined))
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const row = rows[picked]
          const tab = row && onButton ? opened(row.url) : undefined
          if (tab) {
            drop()
            onSwitch?.(tab)
          } else if (row) go(row.url, false)
          else if (address.trim()) go(address)
        }}
        style={{
          position: 'relative',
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
        <BarButton label={t('browser.back')} disabled={!page.canGoBack} onClick={() => run(api.back(pageId))}>
          <BackIcon size={15} />
        </BarButton>
        <BarButton
          label={t('browser.forward')}
          disabled={!page.canGoForward}
          onClick={() => run(api.act(pageId, { do: 'forward' }))}
        >
          <ForwardIcon size={15} />
        </BarButton>
        {page.loading && !blank ? (
          <BarButton
            label={t('browser.stop')}
            disabled={false}
            busy
            onClick={() => run(api.act(pageId, { do: 'stop' }))}
          >
            <CloseIcon size={14} />
          </BarButton>
        ) : (
          <BarButton label={t('browser.reload')} disabled={blank} onClick={() => run(api.reload(pageId))}>
            <RefreshIcon size={14} />
          </BarButton>
        )}
        <div style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex' }}>
          <input
            ref={input}
            aria-label={t('browser.address')}
            placeholder={t('browser.placeholder')}
            className="mono"
            spellCheck={false}
            autoCapitalize="off"
            value={address}
            {...(history
              ? {
                  role: 'combobox',
                  'aria-expanded': rows.length > 0,
                  'aria-controls': `suggest-${pageId}`,
                  ...(picked >= 0 ? { 'aria-activedescendant': `suggest-${pageId}-${picked}` } : {}),
                }
              : {})}
            onChange={(e) => {
              setDraft(e.target.value)
              setPicked(-1)
              setOnButton(false)
            }}
            onFocus={(e) => {
              setFocused(true)
              e.target.select()
            }}
            // 페이지로 돌아간 뒤에는 적다 만 글이 아니라 지금 보는 주소를 보인다.
            onBlur={() => {
              setFocused(false)
              drop()
              setFailed(undefined)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (rows.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                const n = rows.length + 1
                setOnButton(false)
                setPicked(((picked + 1 + (e.key === 'ArrowDown' ? 1 : n - 1)) % n) - 1)
                return
              }
              const row = rows[picked]
              if (e.key === 'Tab' && row && opened(row.url) && e.shiftKey === onButton) {
                e.preventDefault()
                return setOnButton(!onButton)
              }
              if (e.key !== 'Escape') return
              drop()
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
          {link && !focused && (
            <span className="browser-link" data-link>
              <span className="browser-clip">{link}</span>
            </span>
          )}
        </div>
        {children}
        {rows.length > 0 && (
          <div
            id={`suggest-${pageId}`}
            role="listbox"
            aria-label={t('browser.history')}
            data-over-page
            className="browser-suggest"
          >
            {rows.map((v, i) => (
              <div
                key={v.url}
                id={`suggest-${pageId}-${i}`}
                role="option"
                aria-selected={i === picked}
                title={v.url}
                // 누르는 동안 주소 칸이 초점을 잃으면 목록이 먼저 사라진다.
                onMouseDown={(e) => {
                  e.preventDefault()
                  if (e.button === 0) go(v.url, false)
                }}
              >
                <span className="browser-clip">{v.title || URL.parse(v.url)?.host}</span>
                <span className="browser-clip dim">{v.url}</span>
                {opened(v.url) && (
                  <button
                    type="button"
                    tabIndex={-1}
                    data-on={onButton && i === picked}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      const tab = opened(v.url)
                      drop()
                      if (tab) onSwitch?.(tab)
                    }}
                  >
                    {t('browser.switchTab')}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </form>
      {failed && (
        <div role="alert" style={{ padding: '6px 10px 0', fontSize: 12, color: 'var(--redtext)' }}>
          {failed}
        </div>
      )}
    </>
  )
}

export function BarButton(p: {
  label: string
  disabled: boolean
  busy?: boolean
  pressed?: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={p.label}
      title={p.label}
      aria-busy={p.busy}
      aria-pressed={p.pressed}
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
        color: p.busy || p.pressed ? 'var(--accent)' : 'var(--muted)',
        opacity: p.disabled ? 0.45 : 1,
      }}
    >
      {p.children}
    </button>
  )
}
