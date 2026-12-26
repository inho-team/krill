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

/** Turns the reason a browser request failed into the UI language. Unknown errors keep the server's text. */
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

/** An empty new tab. A new window opened without an address is filled in by its opener, so it does not count as empty. */
export const isBlank = (page: BrowserPage | undefined) => page?.url === 'about:blank' && !page.openerId

/** The rest filled in after the typed text. */
type Tail = { text: string; url: string }

/** The top row (where Enter goes now) and the rows below. Without engine, no search is in progress. */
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

/** Shows the chosen row's address in the field. A search row keeps the typed words. */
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

/** Back, reload and the address bar. Focuses the address bar when an empty tab is shown. */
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
  /** Shows matches from history while typing. The value is the site that the typed words would search. Used only in my tabs. */
  history?: BrowserSearch
  /** Focuses the address field when it changes. */
  focus?: number
  /** The link hovered on the page. Shown instead of the address unless typing. */
  link?: string
  /** Open tabs. If a found address is already open, that tab can be shown. */
  open?: Record<string, BrowserPage>
  /** The device of the worktree being viewed. localhost addresses open on that device. */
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
  /** The chosen row. -1 is the top row, where Enter goes now. */
  const [picked, setPicked] = useState(-1)
  /** Tab moved to the button of the chosen row. Focus stays in the address field. */
  const [onButton, setOnButton] = useState(false)
  const [focused, setFocused] = useState(false)
  /** Closes only the list and keeps the typed text (Esc). */
  const [closed, setClosed] = useState(false)
  /** The rest filled in after the typed text. Shown selected, so typing on replaces it. */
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
            // Keeps a late answer from touching a moved cursor or text already filled in.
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
    // Restores the selection even when the same text is filled in again.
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
          // A file path is not an address. Pressing Enter on it as is reloads.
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
              // Does not fill in on paste, delete or Hangul composition. Text just deleted must not come back.
              typing.current = !!history && how.inputType === 'insertText' && e.target.selectionStart === now.length
              setDraft(now)
              setTail(typing.current ? complete(now, visits) : undefined)
              setClosed(false)
              pick(-1)
            }}
            // Moving the cursor accepts the filled text as typed.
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
            // After returning to the page, shows the current address rather than half-typed text.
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
                // Returning to the top also restores the selection of the filled text.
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
              // Undoes one step at a time: the chosen row, the list, then the typed text.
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
