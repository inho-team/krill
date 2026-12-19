import type { CloudflareStatus, DeviceSummary, PairCode, RemoteSettingsPatch, RemoteStatus } from '@krill/protocol'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import type { KrillClient } from '../api/client.js'
import { ApiFailure } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { CloudflareSection } from './CloudflareSection.js'

type Props = { remote: KrillClient['remote']; onClose(): void; cloudflarePollMs?: number }

const msg = (e: unknown) => (e instanceof ApiFailure ? e.error.message : (e as Error).message)

/** 헤더 ⚙ 설정(4.9절 중 폰 접속만): 외부 접속 켜기, Tailscale 주소, 폰 추가(QR·코드), 등록 폰, 폰 크기. */
export function RemoteDialog({ remote, onClose, cloudflarePollMs }: Props) {
  const { t } = useI18n()
  const [status, setStatus] = useState<RemoteStatus>()
  const [cf, setCf] = useState<CloudflareStatus>()
  const [devices, setDevices] = useState<DeviceSummary[]>([])
  const [code, setCode] = useState<PairCode & { qr?: string; shownAt: number }>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const now = useNow(code !== undefined)

  useEffect(() => {
    let live = true
    // 하나가 실패해도 나머지 칸은 보이게 따로 받는다.
    Promise.all([remote.status(), remote.devices()])
      .then(([s, d]) => {
        if (!live) return
        setStatus(s)
        setDevices(d)
      })
      .catch((e: unknown) => live && setError(msg(e)))
    remote
      .cloudflare()
      .then((c) => live && setCf(c))
      .catch((e: unknown) => live && setError(msg(e)))
    return () => {
      live = false
    }
  }, [remote])

  const patch = (p: RemoteSettingsPatch) => {
    setBusy(true)
    setError(undefined)
    remote
      .patch(p)
      .then(setStatus)
      .catch((e: unknown) => setError(msg(e)))
      .finally(() => setBusy(false))
  }
  const addPhone = () => {
    setError(undefined)
    remote
      .code()
      .then(async (c) => {
        const target = c.url ?? c.code
        const svg = await QRCode.toString(target, { type: 'svg', margin: 1, width: 168 })
        setCode({ ...c, qr: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, shownAt: Date.now() })
      })
      .catch((e: unknown) => setError(msg(e)))
  }
  const revoke = (d: DeviceSummary) =>
    remote
      .revoke(d.id)
      .then(() => setDevices((list) => list.filter((x) => x.id !== d.id)))
      .catch((e: unknown) => setError(msg(e)))

  // 폰은 Tailscale이나 Cloudflare 중 하나가 켜져 있으면 더할 수 있다.
  const canAdd = !!status?.enabled || !!cf?.enabled
  const left = code ? Math.max(0, Math.floor((code.expiresAt - Math.max(now, code.shownAt)) / 1000)) : 0
  const label = { fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' } as const
  const row = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 36 } as const
  const tsText =
    status?.tailscale === 'ok'
      ? t('remote.tailscale.ok')
      : status?.tailscale === 'error'
        ? t('remote.tailscale.error', { error: status.error ?? '' })
        : t('remote.tailscale.missing')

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
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('remote.title')}
        style={{
          width: 520,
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
          <span style={{ fontSize: 16, fontWeight: 600 }}>{t('remote.title')}</span>
          <button
            aria-label={t('add.close')}
            onClick={onClose}
            style={{
              marginLeft: 'auto',
              width: 32,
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 20 }}>
          <label style={row}>
            <input
              type="checkbox"
              checked={status?.enabled ?? false}
              disabled={!status || busy}
              onChange={(e) => patch({ enabled: e.target.checked })}
            />
            <span style={{ fontWeight: 500 }}>{t('remote.enable')}</span>
          </label>
          {status?.enabled && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
              <span style={{ color: status.tailscale === 'ok' ? 'var(--green)' : 'var(--redtext)' }}>{tsText}</span>
              {status.url && (
                <span style={{ display: 'flex', gap: 8 }}>
                  <span style={{ color: 'var(--muted)' }}>{t('remote.address')}</span>
                  <span className="mono" style={{ userSelect: 'all' }}>
                    {status.url}
                  </span>
                </span>
              )}
            </div>
          )}
          <CloudflareSection
            remote={remote}
            status={cf}
            onStatus={setCf}
            onError={setError}
            errorText={msg}
            {...(cloudflarePollMs ? { pollMs: cloudflarePollMs } : {})}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ ...row, justifyContent: 'space-between' }}>
              <span style={label}>{t('remote.devices')}</span>
              <button
                onClick={addPhone}
                disabled={!canAdd}
                style={{
                  height: 30,
                  padding: '0 12px',
                  borderRadius: 8,
                  border: '1px solid var(--line2)',
                  color: 'var(--text)',
                  opacity: canAdd ? 1 : 0.45,
                }}
              >
                {t('remote.addPhone')}
              </button>
            </div>
            {code && (
              <div
                data-pair-code
                style={{
                  display: 'flex',
                  gap: 16,
                  padding: 12,
                  borderRadius: 12,
                  border: '1px solid var(--line2)',
                  background: 'var(--surface)',
                }}
              >
                {code.qr && (
                  <img
                    src={code.qr}
                    alt={t('remote.qr')}
                    width={168}
                    height={168}
                    style={{ borderRadius: 8, background: '#fff' }}
                  />
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, justifyContent: 'center' }}>
                  <span className="mono" style={{ fontSize: 22, letterSpacing: '.14em', fontWeight: 600 }}>
                    {code.code}
                  </span>
                  <span style={{ fontSize: 12, color: left > 0 ? 'var(--muted)' : 'var(--redtext)' }}>
                    {left > 0
                      ? t('remote.expires', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })
                      : t('remote.expired')}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text4)', lineHeight: 1.5 }}>{t('remote.codeHelp')}</span>
                </div>
              </div>
            )}
            {devices.length === 0 && (
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{t('remote.noDevices')}</span>
            )}
            {devices.map((d) => (
              <div key={d.id} data-device style={{ ...row, paddingLeft: 2 }}>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.name}</span>
                {d.lastSeenAt && (
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {t('remote.lastSeen', { time: new Date(d.lastSeenAt).toLocaleString() })}
                  </span>
                )}
                <button
                  aria-label={t('remote.remove', { name: d.name })}
                  title={t('remote.remove', { name: d.name })}
                  onClick={() => void revoke(d)}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 6,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--muted)',
                  }}
                >
                  <CloseIcon size={12} stroke={2.4} />
                </button>
              </div>
            ))}
          </div>
          <label style={row}>
            <input
              type="checkbox"
              checked={status?.keepPhoneSize ?? false}
              disabled={!status || busy}
              onChange={(e) => patch({ keepPhoneSize: e.target.checked })}
            />
            <span>{t('remote.keepPhoneSize')}</span>
          </label>
          <label style={{ ...row, opacity: status?.keepPhoneSize ? 0.45 : 1 }}>
            <span style={{ flex: 1 }}>{t('remote.restoreMinutes')}</span>
            <input
              type="number"
              min={1}
              max={120}
              key={status?.restoreMinutes}
              defaultValue={status?.restoreMinutes ?? 5}
              disabled={!status || busy || status.keepPhoneSize}
              onBlur={(e) => {
                const n = Math.round(Number(e.target.value))
                if (n >= 1 && n <= 120 && n !== status?.restoreMinutes) patch({ restoreMinutes: n })
              }}
              style={{
                width: 72,
                height: 30,
                padding: '0 8px',
                borderRadius: 8,
                border: '1px solid var(--line2)',
                background: 'var(--bg)',
                color: 'var(--text)',
              }}
            />
          </label>
          {error && <div style={{ color: 'var(--redtext)', fontSize: 12.5 }}>{error}</div>}
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>{t('remote.later')}</div>
        </div>
      </div>
    </div>
  )
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}
