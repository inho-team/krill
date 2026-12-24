import { BROWSER_PERMISSIONS, type BrowserAct, type PageAsk } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { useEscape } from '../theme/useEscape.js'
import './browser.css'

/** 물음이 뜬 직후의 누름과 Enter는 페이지에 하던 것일 수 있다. 이만큼 지난 뒤에 받는다. */
const SETTLE_MS = 500

/**
 * 페이지가 띄운 창과 로그인·권한 요청. 페이지는 창 위에 따로 그려져 겹칠 수 없으므로 페이지 위쪽에 끼워 보인다.
 * 무엇이 물었는지 늘 밝힌다.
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
  /** keep: 이 사이트의 답으로 기억한다. */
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
  const app = ask.kind === 'app' ? (ask.app ?? t('browser.ask.appUnknown', { scheme: ask.scheme })) : ''
  const title =
    ask.kind === 'auth'
      ? t('browser.ask.auth', { host })
      : ask.kind === 'permission'
        ? t('browser.ask.permission', { host })
        : ask.kind === 'app'
          ? t('browser.ask.app', { app })
          : ask.kind === 'link'
            ? t('browser.ask.link')
            : ask.kind === 'account'
              ? t('browser.ask.account', { site: ask.site })
              : t('browser.ask.from', { host })
  const input = { autoComplete: 'off', spellCheck: false, autoCapitalize: 'off' } as const
  return (
    <form
      role="group"
      aria-label={title}
      className="browser-ask"
      // 단추가 아니라 띠에 초점을 둔다. 바로 누른 Enter가 답이 되지 않는다.
      {...(guarded ? { tabIndex: -1, ref: first as React.RefObject<HTMLFormElement> } : {})}
      onSubmit={(e) => {
        e.preventDefault()
        if (ready && ask.kind !== 'account') answer(true, ask.kind === 'permission' || always)
      }}
    >
      <strong>{title}</strong>
      {ask.kind === 'auth' ? (
        <>
          {ask.retry && <p role="alert">{t('browser.ask.retry')}</p>}
          <input
            {...input}
            ref={first as React.RefObject<HTMLInputElement>}
            aria-label={t('browser.ask.user')}
            placeholder={t('browser.ask.user')}
            value={user}
            onChange={(e) => setUser(e.target.value)}
          />
          <input
            {...input}
            type="password"
            aria-label={t('browser.ask.password')}
            placeholder={t('browser.ask.password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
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
            <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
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
              onClick={() => answer(true, false, String(i))}
            >
              {a.name}
              {a.detail && <span style={{ color: 'var(--muted)' }}> {a.detail}</span>}
            </button>
          ))}
        </>
      ) : (
        <p>{ask.text}</p>
      )}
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
            {t(
              ask.kind === 'auth'
                ? 'browser.ask.login'
                : ask.kind === 'permission'
                  ? 'browser.permission.allow'
                  : ask.kind === 'app' || ask.kind === 'link'
                    ? 'browser.ask.appOpen'
                    : 'browser.ask.ok',
            )}
          </button>
        )}
      </div>
    </form>
  )
}
