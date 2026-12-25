import type { PasskeyOptions, UnlockStatus } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { UI_FONT } from '../theme/fonts.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { canUsePasskey, createPasskey, getPasskey, isCancelled, isRegistered } from './passkey.js'
import { PIN, pinInput } from './pin.js'
import { useQuestion } from './unlock.js'

const wide = { flex: 1, height: 48, borderRadius: 10, color: 'var(--text)' } as const
const plain = { ...wide, border: '1px solid var(--line2)' } as const
const strong = { ...wide, background: 'var(--accent-fill)', color: 'var(--accent-on)', fontWeight: 600 } as const

/** 세로로 놓는 단추. */
const tall = { flex: 'none' } as const
/** 이 기기에서 Face ID·지문 권유를 거절했다. */
const DECLINED = 'pitter.passkey-declined'

type Props = { unlock: PitterClient['unlock']; deviceName: string }

/** 원격 관리 잠금 창과 접속 끊김 확인. 관리 요청이 막히면 저절로 뜬다. */
export function UnlockSheet({ unlock, deviceName }: Props) {
  const { t } = useI18n()
  const question = useQuestion(unlock.gate)
  const done = (ok: boolean) => unlock.gate.answer(ok)
  if (!question) return null
  if (question === 'unlock') return <Unlock unlock={unlock} deviceName={deviceName} onDone={done} />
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

function Unlock({ unlock, deviceName, onDone }: Props & { onDone(ok: boolean): void }) {
  const { t } = useI18n()
  const [status, setStatus] = useState<UnlockStatus>()
  /** 이 화면에서 Face ID·지문을 쓸 수 있는지. */
  const [usable, setUsable] = useState(false)
  /** 미리 받아 둔 질문값. 있으면 Face ID·지문 단추를 보인다. */
  const [keys, setKeys] = useState<PasskeyOptions>()
  /** PIN으로 푼 뒤 등록을 권할 때의 질문값. */
  const [offer, setOffer] = useState<PasskeyOptions>()
  const [enroll, setEnroll] = useState(() => localStorage.getItem(DECLINED) === null)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => {
    let live = true
    const load = async () => {
      const [s, can] = await Promise.all([unlock.status(), canUsePasskey()])
      // 질문값을 못 받으면 PIN으로 푼다.
      const o = can && s.passkey ? await unlock.passkeyOptions('get').catch(() => undefined) : undefined
      if (!live) return
      setUsable(can)
      if (s.passkey) setEnroll(false)
      setKeys(o)
      setStatus(s)
    }
    load().catch((e: unknown) => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [unlock])

  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await unlock.pin(pin)
    } catch (e) {
      const code = e instanceof ApiFailure ? e.error.code : undefined
      const s = await unlock.status().catch(() => undefined)
      if (s) setStatus(s)
      // 잠겼거나 PIN이 없으면 상태에 맞는 안내가 대신 보인다.
      if (code === 'pin_wrong' && !s?.pinLocked)
        setError(s ? t('lock.wrong', { count: s.triesLeft }) : t('lock.wrongShort'))
      else if (code !== 'pin_wrong' && code !== 'pin_locked' && code !== 'pin_not_set') setError((e as Error).message)
      setPin('')
      return setBusy(false)
    }
    const o = usable && enroll ? await unlock.passkeyOptions('create').catch(() => undefined) : undefined
    if (!o) return onDone(true)
    setOffer(o)
    setBusy(false)
  }

  /** 단추를 누른 자리에서 바로 인증 창을 부른다. 못 했으면 새 질문값을 받아 다시 누를 수 있게 한다. */
  const passkey = async (prompt: Promise<void>, kind: 'get' | 'create') => {
    setBusy(true)
    setError(undefined)
    try {
      await prompt
      return onDone(true)
    } catch (e) {
      if (kind === 'create' && isRegistered(e)) return onDone(true)
      if (!isCancelled(e)) setError(t(kind === 'get' ? 'lock.passkeyFailed' : 'lock.offer.failed'))
    }
    const o = await unlock.passkeyOptions(kind).catch(() => undefined)
    if (kind === 'get') setKeys(o)
    else if (o) setOffer(o)
    setBusy(false)
  }
  const alert = error && (
    <span role="alert" style={{ color: 'var(--redtext)', fontSize: 13.5 }}>
      {error}
    </span>
  )

  if (offer)
    return (
      <Frame title={t('lock.offer.title')} onCancel={() => onDone(true)}>
        <span style={{ lineHeight: 1.5 }}>{t('lock.offer.body')}</span>
        {alert}
        <button
          disabled={busy}
          style={{ ...strong, ...tall }}
          onClick={() => void passkey(createPasskey(offer, deviceName).then(unlock.registerPasskey), 'create')}
        >
          {t('lock.offer.yes')}
        </button>
        <button
          disabled={busy}
          style={{ ...plain, ...tall }}
          onClick={() => {
            localStorage.setItem(DECLINED, '1')
            onDone(true)
          }}
        >
          {t('lock.offer.no')}
        </button>
      </Frame>
    )

  const blocked = !status
    ? undefined
    : !status.pinSet
      ? t('lock.notSet')
      : status.pinLocked
        ? t('lock.locked')
        : undefined

  return (
    <Frame title={t('lock.title')} onCancel={() => onDone(false)}>
      {keys && (
        <button
          disabled={busy}
          style={{ ...strong, ...tall }}
          onClick={() => void passkey(getPasskey(keys).then(unlock.passkey), 'get')}
        >
          {t('lock.passkey')}
        </button>
      )}
      {blocked ? (
        <span style={{ lineHeight: 1.5 }}>{blocked}</span>
      ) : (
        status && (
          <form
            id="krill-unlock"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <input
              {...pinInput}
              aria-label={t('lock.pin')}
              placeholder={t('lock.pin')}
              autoFocus={!keys}
              value={pin}
              disabled={busy}
              onChange={(e) => setPin(e.target.value)}
            />
            {/* 앞서 거절했거나, 등록한 패스키를 이 기기에서 지운 경우에도 다시 등록할 수 있다. */}
            {usable && (status.passkey || localStorage.getItem(DECLINED) !== null) && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, fontSize: 13.5 }}>
                <input
                  type="checkbox"
                  checked={enroll}
                  onChange={(e) => setEnroll(e.target.checked)}
                  style={{ width: 20, height: 20 }}
                />
                {t('lock.passkeyAgain')}
              </label>
            )}
          </form>
        )
      )}
      {alert}
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={plain} onClick={() => onDone(false)}>
          {t('add.cancel')}
        </button>
        {!blocked && (
          <button
            type="submit"
            form="krill-unlock"
            disabled={busy || !PIN.test(pin)}
            style={{ ...(keys ? plain : strong), opacity: busy || !PIN.test(pin) ? 0.5 : 1 }}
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
        fontFamily: UI_FONT,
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
