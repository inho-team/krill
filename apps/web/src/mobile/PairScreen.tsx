import type { WhoAmI } from '@pitter/protocol'
import { useState } from 'react'
import { ApiFailure } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { BrandMark } from '../theme/BrandMark.js'
import { UI_FONT } from '../theme/fonts.js'

type Props = {
  /** The code to prefill when opened through a link (/pair?code=). */
  code?: string
  claim(code: string, name: string): Promise<WhoAmI>
  onDone(who: WhoAmI): void
  /** Guidance to add to the home screen first when opened in iPhone Safari (home screen apps keep separate cookies). */
  installHint?: boolean
  /** When opened on a remote desktop (Windows): calls it a computer instead of a phone. */
  computer?: boolean
}

const CODE = /^[A-HJ-NP-Z2-9]{8}$/

/** The phone registration screen. Sends the one-time code from Pitter on the Mac and this phone's name, and the server sets the device cookie. */
export function PairScreen({ code: initial = '', claim, onDone, installHint = false, computer = false }: Props) {
  const { t } = useI18n()
  const [code, setCode] = useState(initial.toUpperCase())
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const ready = CODE.test(code) && name.trim().length > 0
  const input = {
    height: 48,
    padding: '0 14px',
    borderRadius: 10,
    border: '1px solid var(--line2)',
    background: 'var(--surface)',
    color: 'var(--text)',
    fontSize: 16,
    outline: 'none',
  } as const
  return (
    <div
      className="kr"
      style={{
        minHeight: '100dvh',
        boxSizing: 'border-box',
        padding: 'calc(48px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom))',
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        background: 'var(--bg)',
        color: 'var(--text)',
        fontFamily: UI_FONT,
        fontSize: 14,
      }}
    >
      <BrandMark height={40} />
      <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{t(computer ? 'pair.pc.title' : 'pair.title')}</h1>
      <p style={{ margin: 0, color: 'var(--text4)', lineHeight: 1.5 }}>
        {initial ? t('pair.body') : t('pair.needCode')}
      </p>
      {installHint && (
        <p
          data-install-hint
          style={{
            margin: 0,
            padding: '10px 12px',
            borderRadius: 10,
            border: '1px solid var(--line2)',
            background: 'var(--surface)',
            color: 'var(--text3)',
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          {t('pair.installHint')}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready || busy) return
          setBusy(true)
          setError(undefined)
          claim(code, name.trim())
            .then(onDone)
            .catch((err: unknown) => setError(err instanceof ApiFailure ? err.error.message : (err as Error).message))
            .finally(() => setBusy(false))
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text3)' }}>{t('pair.code')}</span>
          <input
            className="mono"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
            maxLength={8}
            autoCapitalize="characters"
            autoComplete="off"
            style={{ ...input, letterSpacing: '.12em' }}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text3)' }}>
            {t(computer ? 'pair.pc.name' : 'pair.name')}
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t(computer ? 'pair.pc.namePlaceholder' : 'pair.namePlaceholder')}
            maxLength={60}
            style={input}
          />
        </label>
        {error && <div style={{ color: 'var(--redtext)', fontSize: 13 }}>{error}</div>}
        <button
          type="submit"
          disabled={!ready || busy}
          style={{
            height: 48,
            borderRadius: 10,
            background: 'var(--accent-fill)',
            color: 'var(--accent-on)',
            fontSize: 15,
            fontWeight: 600,
            opacity: ready && !busy ? 1 : 0.5,
          }}
        >
          {t(computer ? 'pair.pc.submit' : 'pair.submit')}
        </button>
      </form>
    </div>
  )
}
