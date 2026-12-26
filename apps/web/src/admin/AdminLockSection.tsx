import type { AdminLockStatus } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { PIN, pinInput } from './pin.js'

const btn = {
  height: 30,
  padding: '0 12px',
  borderRadius: 8,
  border: '1px solid var(--line2)',
  color: 'var(--text)',
} as const
const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, minHeight: 36 } as const
const note = { flex: 1, minWidth: 200, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 } as const
const field = { ...pinInput, style: { ...pinInput.style, height: 36, fontSize: 14 } } as const

/** The remote admin lock in the Mac window: sets the PIN and unlocks phones whose PIN is locked out. names holds device names. */
export function AdminLockSection({ api, names }: { api: PitterClient['adminLock']; names: Record<string, string> }) {
  const { t } = useI18n()
  const [status, setStatus] = useState<AdminLockStatus>()
  const [step, setStep] = useState<'idle' | 'set' | 'clear'>('idle')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => {
    api.status().then(setStatus, (e: unknown) => setError((e as Error).message))
  }, [api])

  const go = (next: typeof step) => {
    setStep(next)
    setPin('')
    setAgain('')
    setError(undefined)
  }
  const run = (work: () => Promise<AdminLockStatus>) => {
    setBusy(true)
    work()
      .then(
        (s) => {
          setStatus(s)
          go('idle')
        },
        (e: unknown) => setError((e as Error).message),
      )
      .finally(() => setBusy(false))
  }
  const locked = status?.devices.filter((d) => d.pinLocked) ?? []

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' }}>
        {t('lock.section')}
      </span>
      {status && step === 'idle' && (
        <div style={row}>
          <span style={note}>{t(status.pinSet ? 'lock.isSet' : 'lock.isNotSet')}</span>
          <button style={btn} onClick={() => go('set')}>
            {t(status.pinSet ? 'lock.change' : 'lock.set')}
          </button>
          {status.pinSet && (
            <button style={btn} onClick={() => go('clear')}>
              {t('lock.remove')}
            </button>
          )}
        </div>
      )}
      {step === 'set' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (pin !== again) return setError(t('lock.mismatch'))
            run(() => api.setPin(pin))
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <span style={{ ...note, flex: 'none' }}>{t('lock.rule')}</span>
          {status?.pinSet && status.devices.some((d) => d.passkeys > 0) && (
            <span style={{ ...note, flex: 'none' }}>{t('lock.passkeysStay')}</span>
          )}
          <input
            {...field}
            aria-label={t('lock.new')}
            placeholder={t('lock.new')}
            autoFocus
            value={pin}
            onChange={(e) => setPin(e.target.value)}
          />
          <input
            {...field}
            aria-label={t('lock.again')}
            placeholder={t('lock.again')}
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" style={btn} onClick={() => go('idle')}>
              {t('add.cancel')}
            </button>
            <button type="submit" style={btn} disabled={busy || !PIN.test(pin)}>
              {t('lock.save')}
            </button>
          </div>
        </form>
      )}
      {step === 'clear' && (
        <div style={row}>
          <span style={note}>{t('lock.removeConfirm')}</span>
          <button style={btn} disabled={busy} onClick={() => run(() => api.clearPin())}>
            {t('lock.removeYes')}
          </button>
          <button style={btn} onClick={() => go('idle')}>
            {t('add.cancel')}
          </button>
        </div>
      )}
      {locked.map((d) => (
        <div key={d.id} style={row}>
          <span style={{ ...note, color: 'var(--redtext)' }}>
            {t('lock.deviceLocked', { name: names[d.id] ?? d.id })}
          </span>
          <button style={btn} disabled={busy} onClick={() => run(() => api.reset(d.id))}>
            {t('lock.reset')}
          </button>
        </div>
      ))}
      {error && (
        <span role="alert" style={{ color: 'var(--redtext)', fontSize: 12.5 }}>
          {error}
        </span>
      )}
    </div>
  )
}
