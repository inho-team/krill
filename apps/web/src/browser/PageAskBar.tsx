import { BROWSER_PERMISSIONS, type BrowserAct, type PageAsk } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import { useEscape } from '../theme/useEscape.js'
import './browser.css'

/** A press or Enter right after the prompt appears may have been meant for the page. Accepted only after this much time. */
const SETTLE_MS = 500
const input = { autoComplete: 'off', spellCheck: false, autoCapitalize: 'off' } as const

function titleOf(ask: PageAsk, host: string, t: Translate): string {
  switch (ask.kind) {
    case 'auth':
      return t('browser.ask.auth', { host })
    case 'permission':
      return t('browser.ask.permission', { host })
    case 'app':
      return t('browser.ask.app', { app: ask.app ?? t('browser.ask.appUnknown', { scheme: ask.scheme }) })
    case 'link':
      return t('browser.ask.link')
    case 'account':
      return t('browser.ask.account', { site: ask.site })
    default:
      return t('browser.ask.from', { host })
  }
}

function submitOf({ kind }: PageAsk) {
  if (kind === 'auth') return 'browser.ask.login'
  if (kind === 'permission') return 'browser.permission.allow'
  return kind === 'app' || kind === 'link' ? 'browser.ask.appOpen' : 'browser.ask.ok'
}

/**
 * Dialogs opened by the page, and login and permission requests. The page is drawn separately over the window and cannot be overlapped, so this is inserted above the page.
 * Always states what is asking.
 */
export function PageAskBar({ ask, act }: { ask: PageAsk; act(a: BrowserAct): void }) {
  const { t } = useI18n()
  const [text, setText] = useState(ask.kind === 'prompt' ? ask.value : '')
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [always, setAlways] = useState(false)
  const guarded = ask.kind === 'permission' || ask.kind === 'app' || ask.kind === 'link'
  const [ready, setReady] = useState(!guarded)
  const first = useRef<HTMLElement>(null)
  useEffect(() => {
    first.current?.focus()
    if (first.current instanceof HTMLInputElement) first.current.select()
  }, [])
  useEffect(() => {
    if (ready) return
    const timer = setTimeout(() => setReady(true), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [ready])
  /** keep: remember this as the answer for the site. */
  const answer = (ok: boolean, keep = false, chosen = text) =>
    act({
      do: 'answer',
      id: ask.id,
      ok,
      ...(ok && (ask.kind === 'prompt' || ask.kind === 'account') ? { text: chosen } : {}),
      ...(ok && ask.kind === 'auth' ? { user, password } : {}),
      ...(keep ? { always: true } : {}),
    })
  useEscape(() => answer(ask.kind === 'alert'))
  const host = /^https?:/.test(ask.from) ? (URL.parse(ask.from)?.host ?? ask.from) : t('browser.ask.page')
  const title = titleOf(ask, host, t)
  return (
    <form
      role="group"
      aria-label={title}
      className="browser-ask"
      // Focus goes to the bar, not a button, so an immediate Enter does not become the answer.
      {...(guarded ? { tabIndex: -1, ref: first as React.RefObject<HTMLFormElement> } : {})}
      onSubmit={(e) => {
        e.preventDefault()
        if (ready && ask.kind !== 'account') answer(true, ask.kind === 'permission' || always)
      }}
    >
      <strong>{title}</strong>
      <AskBody
        ask={ask}
        host={host}
        first={first}
        user={user}
        password={password}
        always={always}
        onUser={setUser}
        onPassword={setPassword}
        onAlways={setAlways}
        onAccount={(i) => answer(true, false, String(i))}
      />
      {ask.kind === 'prompt' && (
        <input
          {...input}
          ref={first as React.RefObject<HTMLInputElement>}
          aria-label={ask.text || t('browser.ask.value')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      <div>
        {ask.kind !== 'alert' && (
          <button type="button" disabled={!ready} onClick={() => answer(false, ask.kind === 'permission')}>
            {t(ask.kind === 'permission' ? 'browser.permission.deny' : 'browser.ask.cancel')}
          </button>
        )}
        {ask.kind !== 'account' && (
          <button
            type="submit"
            className="main"
            disabled={!ready}
            ref={ask.kind === 'alert' || ask.kind === 'confirm' ? (first as React.RefObject<HTMLButtonElement>) : null}
          >
            {t(submitOf(ask))}
          </button>
        )}
      </div>
    </form>
  )
}

/** The middle part, which differs per prompt. */
function AskBody({
  ask,
  host,
  first,
  user,
  password,
  always,
  onUser,
  onPassword,
  onAlways,
  onAccount,
}: {
  ask: PageAsk
  host: string
  first: React.RefObject<HTMLElement | null>
  user: string
  password: string
  always: boolean
  onUser(v: string): void
  onPassword(v: string): void
  onAlways(v: boolean): void
  onAccount(index: number): void
}) {
  const { t } = useI18n()
  return ask.kind === 'auth' ? (
    <>
      {ask.retry && <p role="alert">{t('browser.ask.retry')}</p>}
      <input
        {...input}
        ref={first as React.RefObject<HTMLInputElement>}
        aria-label={t('browser.ask.user')}
        placeholder={t('browser.ask.user')}
        value={user}
        onChange={(e) => onUser(e.target.value)}
      />
      <input
        {...input}
        type="password"
        aria-label={t('browser.ask.password')}
        placeholder={t('browser.ask.password')}
        value={password}
        onChange={(e) => onPassword(e.target.value)}
      />
    </>
  ) : ask.kind === 'permission' ? (
    <ul>
      {ask.what.map((w) => {
        const known = BROWSER_PERMISSIONS.find((k) => k === w)
        return <li key={w}>{known ? t(`browser.ask.permission.${known}`) : w}</li>
      })}
    </ul>
  ) : ask.kind === 'app' ? (
    <>
      <p>{t('browser.ask.appFrom', { host })}</p>
      <label>
        <input type="checkbox" checked={always} onChange={(e) => onAlways(e.target.checked)} />
        {t('browser.ask.appAlways', { host, scheme: ask.scheme })}
      </label>
    </>
  ) : ask.kind === 'link' ? (
    <>
      <p className="mono" style={{ overflowWrap: 'anywhere', maxHeight: 96, overflowY: 'auto' }}>
        {ask.url}
      </p>
      <p>{t('browser.ask.linkWhy')}</p>
    </>
  ) : ask.kind === 'account' ? (
    <>
      {ask.accounts.map((a, i) => (
        <button
          key={i}
          type="button"
          ref={i === 0 ? (first as React.RefObject<HTMLButtonElement>) : null}
          onClick={() => onAccount(i)}
        >
          {a.name}
          {a.detail && <span style={{ color: 'var(--muted)' }}> {a.detail}</span>}
        </button>
      ))}
    </>
  ) : (
    <p>{ask.text}</p>
  )
}
