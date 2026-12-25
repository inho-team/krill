import { useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { CloseIcon } from '../theme/icons.js'
import { useEscape } from '../theme/useEscape.js'

type Props = {
  hasLocal: boolean
  onClose(): void
  onAdd(name: string, code: string): Promise<void>
  onConnectLocal(): Promise<void>
}

/** 기기 추가 대화상자(시안에 없음, 4.0.7절 대화상자 틀로 만든다). */
export function AddHostDialog({ hasLocal, onClose, onAdd, onConnectLocal }: Props) {
  const { t } = useI18n()
  const touch = useCoarsePointer()
  useEscape(onClose)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await f()
      onClose()
    } catch (e) {
      if (!isDeclined(e)) setError(e instanceof ApiFailure ? e.error.message : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const input = {
    height: 36,
    padding: '0 12px',
    borderRadius: 8,
    border: '1px solid var(--line2)',
    background: 'var(--bg)',
    outline: 'none',
  } as const
  const label = { fontSize: 12, fontWeight: 600, color: 'var(--text3)' } as const
  return (
    <div
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        background: 'rgba(0,0,0,.5)',
        padding: 24,
        paddingTop: 'max(24px, env(safe-area-inset-top))',
        display: 'flex',
        // 손가락으로 쓰는 화면에서는 자판에 가리지 않게 위에 둔다.
        alignItems: touch ? 'flex-start' : 'center',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        data-touch={touch || undefined}
        aria-modal="true"
        aria-label={t('add.title')}
        style={{
          width: 'min(460px, 100%)',
          maxHeight: '100%',
          overflowY: 'auto',
          borderRadius: 14,
          background: 'var(--menu)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--line)' }}
        >
          <span style={{ fontSize: 16, fontWeight: 600 }}>{t('add.title')}</span>
          <button
            aria-label={t('add.close')}
            onClick={onClose}
            style={{
              marginLeft: 'auto',
              width: touch ? 44 : 32,
              height: 32,
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--muted)',
            }}
          >
            <CloseIcon size={14} stroke={2.4} />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => onAdd(name.trim(), code.trim()))
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 20 }}
        >
          {!hasLocal && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(onConnectLocal)}
              style={{ height: 36, borderRadius: 8, border: '1px solid var(--line2)', color: 'var(--text)' }}
            >
              {t('add.connectThisMac')}
            </button>
          )}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={label}>{t('add.name')}</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('add.namePlaceholder')}
              style={input}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={label}>{t('add.code')}</span>
            <input
              data-private-input=""
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={t('add.codePlaceholder')}
              className="mono"
              style={{ ...input, fontSize: 12 }}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>{t('add.help')}</span>
          {error && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--redtext)' }}>
              {error}
            </span>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                height: 36,
                padding: '0 14px',
                borderRadius: 8,
                border: '1px solid var(--line2)',
                color: 'var(--text)',
              }}
            >
              {t('add.cancel')}
            </button>
            <button
              type="submit"
              disabled={busy || !name.trim() || !code.trim()}
              style={{
                height: 36,
                padding: '0 14px',
                borderRadius: 8,
                background: 'var(--accent-fill)',
                color: 'var(--accent-on)',
                fontWeight: 600,
              }}
            >
              {t('add.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
