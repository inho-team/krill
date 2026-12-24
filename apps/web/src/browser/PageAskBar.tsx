import type { BrowserAct, PageAsk } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { useEscape } from '../theme/useEscape.js'
import './browser.css'

/**
 * 페이지가 띄운 창과 로그인 요청. 페이지는 창 위에 따로 그려져 겹칠 수 없으므로 페이지 위쪽에 끼워 보인다.
 * 무엇이 물었는지 늘 밝힌다.
 */
export function PageAskBar({ ask, act }: { ask: PageAsk; act(a: BrowserAct): void }) {
  const { t } = useI18n()
  const [text, setText] = useState(ask.kind === 'prompt' ? ask.value : '')
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const first = useRef<HTMLElement>(null)
  useEffect(() => {
    first.current?.focus()
    if (first.current instanceof HTMLInputElement) first.current.select()
  }, [])
  const answer = (ok: boolean) =>
    act({
      do: 'answer',
      id: ask.id,
      ok,
      ...(ok && ask.kind === 'prompt' ? { text } : {}),
      ...(ok && ask.kind === 'auth' ? { user, password } : {}),
    })
  useEscape(() => answer(ask.kind === 'alert'))
  const host = /^https?:/.test(ask.from) ? (URL.parse(ask.from)?.host ?? ask.from) : t('browser.ask.page')
  const input = { autoComplete: 'off', spellCheck: false, autoCapitalize: 'off' } as const
  return (
    <form
      role="group"
      aria-label={t('browser.ask.from', { host })}
      className="browser-ask"
      onSubmit={(e) => {
        e.preventDefault()
        answer(true)
      }}
    >
      <strong>{ask.kind === 'auth' ? t('browser.ask.auth', { host }) : t('browser.ask.from', { host })}</strong>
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
          <button type="button" onClick={() => answer(false)}>
            {t('browser.ask.cancel')}
          </button>
        )}
        <button
          type="submit"
          className="main"
          ref={ask.kind === 'alert' || ask.kind === 'confirm' ? (first as React.RefObject<HTMLButtonElement>) : null}
        >
          {t(ask.kind === 'auth' ? 'browser.ask.login' : 'browser.ask.ok')}
        </button>
      </div>
    </form>
  )
}
