import {
  browserFailureIn,
  addressOf,
  completeAddress,
  readTyped,
  type BrowserPage,
  type BrowserSearch,
  type BrowserVisit,
} from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { BackIcon, CloseIcon, ForwardIcon, RefreshIcon } from '../theme/icons.js'
import './browser.css'
import { LoadProgress } from './LoadProgress.js'
import { SuggestList, type Suggestion } from './SuggestList.js'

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
  const failure = e instanceof ApiFailure ? browserFailureIn(e.error) : undefined
  if (failure) return t(`browser.fail.${failure}`)
  return e instanceof Error ? e.message : String(e)
}

/** 빈 새 탭. 주소 없이 연 새 창은 연 쪽이 내용을 채우므로 빈 탭으로 보지 않는다. */
export const isBlank = (page: BrowserPage | undefined) => page?.url === 'about:blank' && !page.openerId

/** 적은 글 뒤에 채운 나머지. */
type Tail = { text: string; url: string }

/** 맨 위 줄(지금 Enter를 누르면 갈 곳)과 그 아래 줄. engine이 없으면 찾지 않는 중이다. */
function suggestionsOf(
  engine: BrowserSearch | undefined,
  query: string,
  tail: Tail | undefined,
  visits: BrowserVisit[],
): { top: Suggestion | undefined; rows: Suggestion[] } {
  const typed = engine && readTyped(query, engine)
  const asTyped: Suggestion | undefined = typed && {
    url: typed.url,
    title: query,
    ...(typed.search ? { search: engine } : {}),
  }
  const top = tail ? { url: tail.url, title: tail.text } : asTyped
  if (!engine) return { top, rows: [] }
  return {
    top,
    rows: [
      ...visits.filter((v) => v.url !== top?.url).map((v) => ({ ...v, visited: true })),
      ...(tail && asTyped && asTyped.url !== tail.url ? [asTyped] : []),
    ],
  }
}

/** 고른 줄의 주소를 칸에 채워 보인다. 검색 줄은 적은 말 그대로 둔다. */
const shownOf = (row: Suggestion | undefined, tail: Tail | undefined, address: string) =>
  row && !row.search ? row.url : (tail?.text ?? address)

const comboOf = (id: string, showing: boolean, picked: number) =>
  ({
    role: 'combobox',
    'aria-expanded': showing,
    'aria-controls': id,
    'aria-autocomplete': 'both',
    ...(showing ? { 'aria-activedescendant': `${id}-${picked}` } : {}),
  }) as const

function NavButtons({
  api,
  page,
  run,
}: {
  api: PitterClient['browser']
  page: BrowserPage
  run(p: Promise<unknown>): void
}) {
  const { t } = useI18n()
  const blank = isBlank(page)
  const pageId = page.id
  return (
    <>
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
        <BarButton label={t('browser.stop')} disabled={false} busy onClick={() => run(api.act(pageId, { do: 'stop' }))}>
          <CloseIcon size={14} />
        </BarButton>
      ) : (
        <BarButton label={t('browser.reload')} disabled={blank} onClick={() => run(api.reload(pageId))}>
          <RefreshIcon size={14} />
        </BarButton>
      )}
    </>
  )
}

/** 뒤로, 새로고침, 주소 줄. 빈 탭을 보고 있으면 주소 줄에 초점을 준다. */
export function AddressBar({
  api,
  page,
  active,
  history,
  focus = 0,
  link = '',
  open,
  host,
  onSwitch,
  children,
}: {
  api: PitterClient['browser']
  page: BrowserPage
  active: boolean
  /** 적는 동안 방문 기록에서 찾아 보인다. 값은 적은 말을 찾을 사이트다. 내 탭에서만 쓴다. */
  history?: BrowserSearch
  /** 바뀌면 주소 칸에 초점을 준다. */
  focus?: number
  /** 페이지에서 마우스를 올린 링크. 적는 중이 아니면 주소 대신 보인다. */
  link?: string
  /** 열린 탭. 찾은 주소가 이미 열려 있으면 그 탭으로 갈 수 있다. */
  open?: Record<string, BrowserPage>
  /** 보고 있는 워크트리의 기기. localhost 주소를 그 기기에서 연다. */
  host?: string | undefined
  onSwitch?(pageId: string): void
  children?: ReactNode
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<string>()
  const [failed, setFailed] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const blank = isBlank(page)
  const pageId = page.id
  const address = draft ?? (blank ? '' : addressOf(page))

  useEffect(() => {
    if (active && blank) input.current?.focus()
  }, [active, blank])
  useEffect(() => {
    if (focus) input.current?.focus()
  }, [focus])

  const [visits, setVisits] = useState<BrowserVisit[]>([])
  /** 고른 줄. -1은 맨 위 줄로, 지금 Enter를 누르면 갈 곳이다. */
  const [picked, setPicked] = useState(-1)
  /** Tab으로 고른 줄의 단추에 갔다. 초점은 주소 칸에 남는다. */
  const [onButton, setOnButton] = useState(false)
  const [focused, setFocused] = useState(false)
  /** 목록만 닫고 적던 글은 둔다(Esc). */
  const [closed, setClosed] = useState(false)
  /** 적은 글 뒤에 채운 나머지. 골라 둔 채로 보이므로 이어서 적으면 덮인다. */
  const [tail, setTail] = useState<Tail>()
  const typing = useRef(false)
  const query = draft?.trim() ?? ''
  const asks = !!history && draft !== undefined
  const complete = (typed: string, from: BrowserVisit[]) => {
    for (const v of from) {
      const got = completeAddress(typed, v.url)
      if (got) return got
    }
    return undefined
  }
  useEffect(() => {
    if (!asks) return
    let off = false
    const timer = setTimeout(
      () =>
        void api.history(query, SUGGESTIONS).then(
          (v) => {
            if (off) return
            setVisits(v)
            const box = input.current
            // 늦게 온 답이 옮긴 커서나 이미 채운 글을 건드리지 않게 한다.
            if (typing.current && box?.value === draft && box.selectionStart === draft?.length)
              setTail((now) => now ?? complete(draft!, v))
          },
          () => {},
        ),
      SUGGEST_MS,
    )
    return () => {
      off = true
      clearTimeout(timer)
    }
  }, [api, asks, draft, query])
  useLayoutEffect(() => {
    if (tail && draft !== undefined) input.current?.setSelectionRange(draft.length, tail.text.length)
    // 같은 글을 다시 채워도 고른 자리를 되돌린다.
  }, [tail, draft])

  const { top, rows } = suggestionsOf(asks ? history : undefined, query, tail, visits)
  const showing = asks && !closed && (rows.length > 0 || !!top)
  const row = showing ? rows[picked] : undefined
  const shown = shownOf(row, tail, address)
  const opened = (url: string) =>
    onSwitch && Object.values(open ?? {}).find((p) => p.id !== pageId && p.url === url)?.id
  const pick = (to: number) => {
    setPicked(to)
    setOnButton(false)
  }
  const drop = () => {
    typing.current = false
    setDraft(undefined)
    setVisits([])
    setTail(undefined)
    setClosed(false)
    pick(-1)
  }

  const run = (p: Promise<unknown>, done = () => {}) => {
    setFailed(undefined)
    void p.then(done, (e: unknown) => setFailed(browserErrorText(e, t)))
  }
  const go = (url: string, typed = true) => {
    typing.current = false
    setClosed(true)
    pick(-1)
    run(api.navigate(pageId, url, typed, host), drop)
  }
  const switchTo = (url: string) => {
    const tab = opened(url)
    drop()
    if (tab) onSwitch?.(tab)
  }
  const forget = (url: string) => {
    typing.current = false
    setTail(undefined)
    pick(-1)
    run(api.forget(url), () => setVisits((all) => all.filter((v) => v.url !== url)))
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (row && onButton) switchTo(row.url)
          else if (row) go(row.url, false)
          else if (tail) go(tail.url, false)
          // 파일의 경로는 주소가 아니다. 그대로 Enter를 누르면 다시 읽는다.
          else if (page.doc && draft === undefined) run(api.reload(pageId))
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
        <NavButtons api={api} page={page} run={run} />
        <div style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex' }}>
          <input
            ref={input}
            aria-label={t('browser.address')}
            placeholder={t('browser.placeholder')}
            className="mono"
            spellCheck={false}
            autoCapitalize="off"
            value={shown}
            {...(history ? comboOf(`suggest-${pageId}`, showing, picked) : {})}
            onChange={(e) => {
              const now = e.target.value
              const how = e.nativeEvent as InputEvent
              // 붙여넣기, 지우기, 한글 조합에는 채우지 않는다. 방금 지운 글이 되살아나면 안 된다.
              typing.current = !!history && how.inputType === 'insertText' && e.target.selectionStart === now.length
              setDraft(now)
              setTail(typing.current ? complete(now, visits) : undefined)
              setClosed(false)
              pick(-1)
            }}
            // 커서를 옮기면 채운 글을 적은 글로 받아들인다.
            onSelect={(e) => {
              const box = e.currentTarget
              if (!tail || row || box.value !== tail.text) return
              if (box.selectionStart === draft?.length && box.selectionEnd === tail.text.length) return
              typing.current = false
              setDraft(tail.text)
              setTail(undefined)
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
              if (showing && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                const n = rows.length + 1
                pick(((picked + 1 + (e.key === 'ArrowDown' ? 1 : n - 1)) % n) - 1)
                // 맨 위로 돌아오면 채운 글의 고른 자리도 되돌린다.
                setTail((now) => now && { ...now })
                return
              }
              if (row?.visited && e.key === 'Delete' && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault()
                return forget(row.url)
              }
              if (e.key === 'Tab' && row && opened(row.url) && e.shiftKey === onButton) {
                e.preventDefault()
                return setOnButton(!onButton)
              }
              if (e.key !== 'Escape') return
              setFailed(undefined)
              // 고른 줄 → 목록 → 적던 글 순서로 하나씩 되돌린다.
              if (row) return pick(-1)
              if (showing) {
                typing.current = false
                setTail(undefined)
                return setClosed(true)
              }
              drop()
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
        {showing && (
          <SuggestList
            id={`suggest-${pageId}`}
            api={api}
            top={top}
            rows={rows}
            picked={picked}
            onButton={onButton}
            opened={(url) => !!opened(url)}
            onGo={(url) => go(url, false)}
            onSwitch={switchTo}
            onForget={forget}
          />
        )}
        <LoadProgress loading={page.loading && !blank} failed={!!page.error} />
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
