import type { CloudflareStatus, DeviceSummary, PairCode, RemoteSettingsPatch, RemoteStatus } from '@pitter/protocol'
import QRCode from 'qrcode'
import { useEffect, useState, useRef, useCallback, useId } from 'react'
import { AdminLockSection } from '../admin/AdminLockSection.js'
import { isDeclined } from '../admin/unlock.js'
import type { PitterClient } from '../api/client.js'
import { ApiFailure } from '../api/client.js'
import { useI18n, serverText } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { CloudflareSection } from './CloudflareSection.js'

export type RemotePanelProps = {
  client: Pick<PitterClient, 'remote' | 'adminLock'>
  /** 맥 창. PIN을 정하는 칸은 여기에만 있다. */
  local: boolean
  settingsPage?: boolean
  cloudflarePollMs?: number
}

/** 화면에 보일 오류. 사용자가 취소한 것은 보이지 않는다. */
const msg = (e: unknown) =>
  isDeclined(e) ? undefined : e instanceof ApiFailure ? e.error.message : (e as Error).message

/** 폰 접속 관리: 외부 접속 켜기, 주소, 폰 추가(QR·코드), 등록 폰, 폰 크기. 맥의 대화 상자와 폰 화면이 함께 쓴다. */
export function RemotePanel({ client, local, cloudflarePollMs, settingsPage }: RemotePanelProps) {
  const setupHint = useId()
  const { remote } = client
  const { t, lang } = useI18n()
  const [status, setStatus] = useState<RemoteStatus>()
  const [cf, setCf] = useState<CloudflareStatus>()
  const [devices, setDevices] = useState<DeviceSummary[]>([])
  const [code, setCode] = useState<PairCode & { qr?: string; shownAt: number }>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [route, setRoute] = useState<'tailscale' | 'cloudflare'>()
  const [copy, feedback] = useState<'remote.copied' | 'remote.copyFailed'>()
  const [paired, setPaired] = useState(false)
  const [creating, create] = useState(false)
  const [refreshing, refresh] = useState(false)
  const revision = useRef(0)
  const now = useNow(code?.expiresAt)
  const issuance = useRef(0)
  const receive = useCallback(
    (list: DeviceSummary[], poll = false) => {
      const added = list.some((d) => !devices.some((old) => old.id === d.id))
      if (code && added) {
        setPaired(true)
        setCode(undefined)
      }
      if (!poll || added) setDevices(list)
    },
    [devices, code],
  )

  useEffect(() => {
    let live = true
    // 하나가 실패해도 나머지 칸은 보이게 따로 받는다.
    const failed = (e: unknown) => live && setError(msg(e))
    remote.status().then((s) => live && setStatus(s), failed)
    const request = ++revision.current
    remote.devices().then((list) => {
      if (live && request === revision.current) setDevices(list)
    }, failed)
    remote
      .cloudflare()
      .then((c) => live && setCf(c))
      .catch((e: unknown) => live && setError(msg(e)))
    return () => {
      live = false
    }
  }, [remote])

  const resetPairing = useCallback(() => {
    issuance.current++
    setCode(undefined)
    feedback(undefined)
    setRoute(undefined)
    setPaired(false)
  }, [])
  const updateCloudflare = useCallback(
    (next: CloudflareStatus) => {
      if (next.url !== cf?.url || next.enabled !== cf?.enabled) resetPairing()
      setCf(next)
    },
    [cf?.url, cf?.enabled, resetPairing],
  )
  const patch = (p: RemoteSettingsPatch) => {
    setBusy(true)
    setError(undefined)
    remote
      .patch(p)
      .then((next) => {
        if (next.url !== status?.url || next.enabled !== status?.enabled) resetPairing()
        setStatus(next)
      })
      .catch((e: unknown) => setError(msg(e)))
      .finally(() => setBusy(false))
  }
  const selected =
    route === 'tailscale' && status?.enabled && status.url
      ? route
      : route === 'cloudflare' && cf?.enabled && cf.url
        ? route
        : undefined
  const addPhone = () => {
    feedback(undefined)
    setPaired(false)
    const ticket = ++issuance.current
    setCode(undefined)
    create(true)
    setError(undefined)
    remote
      .code(selected)
      .then(async (c) => {
        const target = c.url ?? c.code
        const svg = await QRCode.toString(target, { type: 'svg', margin: 1, width: 168 })
        if (issuance.current !== ticket) return
        setCode({ ...c, qr: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, shownAt: Date.now() })
      })
      .catch((e: unknown) => setError(msg(e)))
      .finally(() => create(false))
  }
  const revoke = (d: DeviceSummary) => {
    revision.current++
    refresh(false)
    return remote
      .revoke(d.id)
      .then(() => setDevices((list) => list.filter((x) => x.id !== d.id)))
      .catch((e: unknown) => setError(msg(e)))
  }
  function refreshDevices() {
    const request = ++revision.current
    refresh(true)
    setError(undefined)
    void remote
      .devices()
      .then(
        (list) => {
          if (request === revision.current) receive(list)
        },
        (e) => {
          if (request === revision.current) setError(msg(e))
        },
      )
      .finally(() => {
        if (request === revision.current) refresh(false)
      })
  }
  // 폰은 Tailscale이나 Cloudflare 중 하나가 켜져 있으면 더할 수 있다.
  const canAdd = !!status?.enabled || !!cf?.enabled
  const left = code ? Math.max(0, Math.floor((code.expiresAt - Math.max(now, code.shownAt)) / 1000)) : 0
  const watching = local && !!code && left > 0
  useEffect(() => {
    if (!watching || refreshing) return
    let live = true
    const request = revision.current
    let pending = false
    const timer = setInterval(() => {
      if (document.hidden || pending) return
      pending = true
      void remote
        .devices()
        .then(
          (list) => {
            if (!live || request !== revision.current) return
            receive(list, true)
          },
          () => {},
        )
        .finally(() => {
          pending = false
        })
    }, 3000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [watching, refreshing, remote, receive])
  async function copyPairing(value: PairCode) {
    if (value.expiresAt <= Date.now()) return
    try {
      await navigator.clipboard.writeText(value.code)
      feedback('remote.copied')
    } catch {
      feedback('remote.copyFailed')
    }
  }
  const label = { fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' } as const
  const row = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 36 } as const
  const tsText =
    status?.tailscale === 'ok'
      ? t('remote.tailscale.ok')
      : status?.tailscale === 'error'
        ? t('remote.tailscale.error', { error: serverText(status.error) ?? '' })
        : t('remote.tailscale.missing')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {settingsPage && (
        <div className="prefs-list" data-setting="restore">
          <label>
            <span>
              {t('settings.restore')}
              <small>{t('settings.restoreDesc')}</small>
            </span>
            <RestorePicker status={status} busy={busy} patch={patch} />
          </label>
        </div>
      )}
      <section
        data-setting="phonePairing"
        className={settingsPage ? 'mobile-pairing' : undefined}
        style={{ display: 'grid', gap: 10 }}
      >
        {settingsPage && <h3 className="settings-caption">{t('settings.phonePairing')}</h3>}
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
        <details open={!!cf?.enabled}>
          <summary style={{ cursor: 'pointer', fontSize: 13, marginBottom: 8 }}>Cloudflare</summary>
          <CloudflareSection
            remote={remote}
            status={cf}
            onStatus={updateCloudflare}
            onError={setError}
            errorText={msg}
            {...(cloudflarePollMs ? { pollMs: cloudflarePollMs } : {})}
          />
        </details>
        <div style={{ ...row, flexWrap: 'wrap', justifyContent: 'space-between' }}>
          {status?.enabled && cf?.enabled && status.url && cf.url ? (
            <label style={row}>
              <span style={label}>{t('remote.route')}</span>
              <select
                disabled={creating}
                value={selected ?? ''}
                onChange={(e) => {
                  setRoute(
                    e.target.value === 'tailscale'
                      ? 'tailscale'
                      : e.target.value === 'cloudflare'
                        ? 'cloudflare'
                        : undefined,
                  )
                  setCode(undefined)
                }}
              >
                <option value="">{t('remote.autoRoute')}</option>
                <option value="tailscale">Tailscale</option>
                <option value="cloudflare">Cloudflare</option>
              </select>
            </label>
          ) : (
            <span style={label}>{t('remote.qr')}</span>
          )}
          <button
            aria-describedby={canAdd ? undefined : setupHint}
            onClick={addPhone}
            disabled={!canAdd || creating || busy}
            style={{
              height: 30,
              padding: '0 12px',
              borderRadius: 8,
              border: '1px solid var(--line2)',
              color: 'var(--text)',
              opacity: canAdd ? 1 : 0.45,
            }}
          >
            {t(code ? 'remote.newCode' : 'remote.addPhone')}
          </button>
        </div>
        {!canAdd && (
          <span id={setupHint} role="status" style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text3)' }}>
            {t('remote.setupFirst')}
          </span>
        )}
        {paired && <span role="status">{t('remote.paired')}</span>}
        {code && left === 0 && <span role="status">{t('remote.expired')}</span>}
        {code && left > 0 && (
          <div
            data-pair-code
            style={{
              display: 'flex',
              flexWrap: 'wrap',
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
              <span
                className="mono"
                style={{ userSelect: 'all', fontSize: 22, letterSpacing: '.14em', fontWeight: 600 }}
              >
                {code.code}
              </span>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                {t('remote.expires', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
              </span>
              <div className="cleanup-actions">
                <button onClick={() => void copyPairing(code)}>{t('remote.copyCode')}</button>
                <button onClick={() => setCode(undefined)}>{t('remote.hideCode')}</button>
              </div>
              {copy && <span role="status">{t(copy)}</span>}
              <span style={{ fontSize: 12, color: 'var(--text4)', lineHeight: 1.5 }}>{t('remote.codeHelp')}</span>
            </div>
          </div>
        )}
      </section>
      <div
        data-setting="phoneDevices"
        className={settingsPage ? 'mobile-pairing' : undefined}
        style={{ display: 'grid', gap: 8 }}
      >
        <div style={{ ...row, justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span style={label}>{t(settingsPage ? 'settings.phoneDevices' : 'remote.devices')}</span>
          <button disabled={refreshing} onClick={refreshDevices}>
            {t('remote.refreshDevices')}
          </button>
        </div>
        {devices.length === 0 && <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{t('remote.noDevices')}</span>}
        {devices.map((d) => (
          <div key={d.id} data-device style={{ ...row, paddingLeft: 2 }}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.name}</span>
            {d.lastSeenAt ? (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                {t('remote.lastSeen', { time: new Date(d.lastSeenAt).toLocaleString(lang) })}
              </span>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                {t('remote.added', { time: new Date(d.createdAt).toLocaleString(lang) })}
              </span>
            )}
            <button
              className="icon-btn"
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
      {local && (
        <AdminLockSection api={client.adminLock} names={Object.fromEntries(devices.map((d) => [d.id, d.name]))} />
      )}
      {!settingsPage && (
        <>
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
              min={0}
              max={120}
              key={status?.restoreMinutes}
              defaultValue={status?.restoreMinutes ?? 5}
              disabled={!status || busy || status.keepPhoneSize}
              onBlur={(e) => {
                const n = e.target.value === '' ? -1 : Math.round(Number(e.target.value))
                if (n >= 0 && n <= 120 && n !== status?.restoreMinutes) patch({ restoreMinutes: n })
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
        </>
      )}
      {error && (
        <div role="alert" style={{ color: 'var(--redtext)', fontSize: 12.5 }}>
          {error}
        </div>
      )}
    </div>
  )
}

export function RestorePicker({
  status,
  busy,
  patch,
}: {
  status: RemoteStatus | undefined
  busy: boolean
  patch: (p: RemoteSettingsPatch) => void
}) {
  const { t } = useI18n()
  const value = !status ? '' : status.keepPhoneSize ? 'keep' : String(status.restoreMinutes)
  const minutes = [...new Set([0, 1, 5, 30, status?.restoreMinutes ?? 5])].sort((a, b) => a - b)
  return (
    <select
      aria-label={t('settings.restore')}
      style={{
        height: 32,
        padding: '0 8px',
        background: 'var(--bg)',
        color: 'var(--text)',
        borderRadius: 6,
        border: '1px solid var(--line2)',
      }}
      value={value}
      disabled={!status || busy}
      onChange={(e) => {
        const v = e.target.value
        patch(v === 'keep' ? { keepPhoneSize: true } : { keepPhoneSize: false, restoreMinutes: Number(v) })
      }}
    >
      <option value="keep">{t('settings.restore.keep')}</option>
      {minutes.map((m) => (
        <option key={m} value={String(m)}>
          {m === 0 ? t('settings.restore.now') : t('settings.restore.after', { n: m })}
        </option>
      ))}
    </select>
  )
}
function useNow(expiresAt?: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAt) return
    const tick = () => {
      const time = Date.now()
      setNow(time)
      if (time >= expiresAt) clearInterval(id)
    }
    const id = setInterval(tick, 1000)
    tick()
    return () => clearInterval(id)
  }, [expiresAt])
  return now
}
