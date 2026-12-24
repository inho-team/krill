import type { BrowserPage } from '@pitter/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { BackIcon, RefreshIcon } from '../theme/icons.js'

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
  children,
}: {
  api: PitterClient['browser']
  page: BrowserPage
  active: boolean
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

  const run = (p: Promise<unknown>, done = () => {}) => {
    setFailed(undefined)
    void p.then(done, (e: unknown) => setFailed(browserErrorText(e, t)))
  }
  const go = (url: string) => run(api.navigate(pageId, url), () => setDraft(undefined))

  return (
    <>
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
        <BarButton label={t('browser.back')} disabled={!page.canGoBack} onClick={() => run(api.back(pageId))}>
          <BackIcon size={15} />
        </BarButton>
        <BarButton
          label={t('browser.reload')}
          disabled={blank}
          busy={page.loading && !blank}
          onClick={() => run(api.reload(pageId))}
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
        {children}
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
