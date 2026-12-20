import type { UnlockStatus } from '@krill/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ApiFailure, type KrillClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { PIN, pinInput } from './pin.js'
import { useQuestion } from './unlock.js'

const wide = { flex: 1, height: 48, borderRadius: 10, color: 'var(--text)' } as const
const plain = { ...wide, border: '1px solid var(--line2)' } as const
const strong = { ...wide, background: 'var(--accent)', color: '#1A1408', fontWeight: 600 } as const

/** 원격 관리 잠금 창과 접속 끊김 확인. 관리 요청이 막히면 저절로 뜬다. */
export function UnlockSheet({ unlock }: { unlock: KrillClient['unlock'] }) {
  const { t } = useI18n()
  const question = useQuestion(unlock.gate)
  const done = (ok: boolean) => unlock.gate.answer(ok)
  if (!question) return null
  if (question === 'unlock') return <Unlock unlock={unlock} onDone={done} />
  return (
    <Frame title={t('lock.cut.title')} onCancel={() => done(false)}>
      <span style={{ lineHeight: 1.5 }}>{t('lock.cut.body')}</span>
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={plain} onClick={() => done(false)}>
          {t('add.cancel')}
        </button>
        <button style={strong} onClick={() => done(true)}>
          {t('lock.cut.yes')}
        </button>
      </div>
    </Frame>
  )
}

function Unlock({ unlock, onDone }: { unlock: KrillClient['unlock']; onDone(ok: boolean): void }) {
  const { t } = useI18n()
  const [status, setStatus] = useState<UnlockStatus>()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => {
    unlock.status().then(setStatus, (e: unknown) => setError((e as Error).message))
  }, [unlock])

  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await unlock.pin(pin)
      return onDone(true)
    } catch (e) {
      const code = e instanceof ApiFailure ? e.error.code : undefined
      const s = await unlock.status().catch(() => undefined)
      if (s) setStatus(s)
      // 잠겼거나 PIN이 없으면 상태에 맞는 안내가 대신 보인다.
      if (code === 'pin_wrong') setError(s ? t('lock.wrong', { count: s.triesLeft }) : t('lock.wrongShort'))
      else if (code !== 'pin_locked' && code !== 'pin_not_set') setError((e as Error).message)
    }
    setPin('')
    setBusy(false)
  }
  const blocked = !status
    ? undefined
    : !status.pinSet
      ? t('lock.notSet')
      : status.pinLocked
        ? t('lock.locked')
        : undefined

  return (
    <Frame title={t('lock.title')} onCancel={() => onDone(false)}>
      {blocked ? (
        <span style={{ lineHeight: 1.5 }}>{blocked}</span>
      ) : (
        <form
          id="krill-unlock"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <input
            {...pinInput}
            aria-label={t('lock.pin')}
            placeholder={t('lock.pin')}
            autoFocus
            value={pin}
            disabled={!status || busy}
            onChange={(e) => setPin(e.target.value)}
          />
        </form>
      )}
      {error && !blocked && (
        <span role="alert" style={{ color: 'var(--redtext)', fontSize: 13.5 }}>
          {error}
        </span>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={plain} onClick={() => onDone(false)}>
          {t('add.cancel')}
        </button>
        {!blocked && (
          <button
            type="submit"
            form="krill-unlock"
            disabled={busy || !PIN.test(pin)}
            style={{ ...strong, opacity: busy || !PIN.test(pin) ? 0.5 : 1 }}
          >
            {t('lock.submit')}
          </button>
        )}
      </div>
    </Frame>
  )
}

/** 화면 자판에 가리지 않게 위쪽에 띄운다. */
function Frame({ title, onCancel, children }: { title: string; onCancel(): void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 아래에 열린 대화 상자까지 닫지 않는다.
      e.stopImmediatePropagation()
      onCancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  return createPortal(
    <div
      className="kr"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        background: 'rgba(0,0,0,.55)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: 'calc(12vh + env(safe-area-inset-top)) 16px 16px',
        fontSize: 15,
        color: 'var(--text)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          width: '100%',
          maxWidth: 380,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          padding: 20,
          borderRadius: 16,
          background: 'var(--menu)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
        }}
      >
        <span style={{ fontSize: 17, fontWeight: 600 }}>{title}</span>
        {children}
      </div>
    </div>,
    document.body,
  )
}
