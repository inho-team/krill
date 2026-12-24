import type { CloudflarePatch, CloudflareStatus } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { isLocked } from '../admin/unlock.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

type Props = {
  remote: PitterClient['remote']
  status: CloudflareStatus | undefined
  onStatus(s: CloudflareStatus): void
  onError(message: string | undefined): void
  /** 사용자가 취소한 것이면 없다. */
  errorText(e: unknown): string | undefined
  /** 연결 중·오류일 때 상태를 다시 읽는 간격(ms). */
  pollMs?: number
}

const FIELDS = ['hostname', 'team', 'aud'] as const

/** 폰 접속 대화상자의 Cloudflare 칸(설계 6.2: Tunnel 앞에 Access). 터널 토큰은 저장한 뒤 다시 보이지 않는다. */
export function CloudflareSection({ remote, status, onStatus, onError, errorText, pollMs = 2000 }: Props) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<Partial<Record<(typeof FIELDS)[number] | 'token', string>>>({})
  const [busy, setBusy] = useState(false)
  /** 연결을 기다리는 사이 잠겨 상태를 볼 수 없다. */
  const [locked, setLocked] = useState(false)

  const send = (p: CloudflarePatch, after?: () => void) => {
    setBusy(true)
    onError(undefined)
    remote
      .patchCloudflare(p)
      .then((s) => {
        onStatus(s)
        after?.()
      })
      .catch((e: unknown) => onError(errorText(e)))
      .finally(() => setBusy(false))
  }
  // 입력 중인 값 중 저장한 값과 다른 것만 보낸다.
  const changes = () => {
    const p: CloudflarePatch = {}
    for (const k of FIELDS) {
      const v = draft[k]?.trim()
      if (v !== undefined && v !== '' && v !== status?.[k]) p[k] = v
    }
    const token = draft.token?.trim()
    if (token) p.token = token
    return p
  }
  const save = () => {
    const p = changes()
    if (Object.keys(p).length > 0) send(p, () => setDraft({}))
  }
  // 켜기는 저장하지 않은 입력도 함께 보낸다(네 칸을 채우고 바로 켜는 경우).
  const toggle = (enabled: boolean) => send({ ...(enabled ? changes() : {}), enabled }, () => enabled && setDraft({}))

  // cloudflared가 연결되거나 끝나는 것은 서버에서 늦게 바뀐다. 그동안 상태를 다시 읽는다.
  const waiting = !!status?.enabled && (status.state === 'starting' || status.state === 'error')
  useEffect(() => {
    if (!waiting || locked) return
    const id = setInterval(() => {
      remote
        .cloudflare({ quiet: true })
        .then(onStatus)
        .catch((e: unknown) => isLocked(e) && setLocked(true))
    }, pollMs)
    return () => clearInterval(id)
  }, [waiting, locked, remote, onStatus, pollMs])

  const recheck = () =>
    remote
      .cloudflare()
      .then((s) => {
        setLocked(false)
        onStatus(s)
      })
      .catch((e: unknown) => onError(errorText(e)))

  const label = { fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' } as const
  const row = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 36 } as const
  const input = {
    flex: 1,
    minWidth: 0,
    height: 30,
    padding: '0 8px',
    borderRadius: 8,
    border: '1px solid var(--line2)',
    background: 'var(--bg)',
    color: 'var(--text)',
  } as const
  const state = status?.enabled ? status.state : 'off'
  const stateText =
    state === 'ok'
      ? t('remote.cf.ok')
      : state === 'starting'
        ? t('remote.cf.starting')
        : state === 'missing'
          ? t('remote.cf.missing')
          : state === 'error'
            ? t('remote.cf.error', { error: status?.error ?? '' })
            : undefined
  const names = { hostname: t('remote.cf.hostname'), team: t('remote.cf.team'), aud: t('remote.cf.aud') }

  return (
    <div data-cloudflare style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span style={label}>{t('remote.cf.title')}</span>
      <label style={row}>
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={!status || busy}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span style={{ fontWeight: 500 }}>{t('remote.cf.enable')}</span>
      </label>
      {stateText && (
        <span style={{ fontSize: 12.5, color: state === 'ok' ? 'var(--green)' : 'var(--redtext)' }}>{stateText}</span>
      )}
      {locked && (
        <button
          onClick={() => void recheck()}
          style={{
            alignSelf: 'flex-start',
            height: 30,
            padding: '0 12px',
            borderRadius: 8,
            border: '1px solid var(--line2)',
            color: 'var(--text)',
          }}
        >
          {t('lock.recheck')}
        </button>
      )}
      {status?.url && (
        <span style={{ display: 'flex', gap: 8, fontSize: 12.5 }}>
          <span style={{ color: 'var(--muted)' }}>{t('remote.address')}</span>
          <span className="mono" style={{ userSelect: 'all' }}>
            {status.url}
          </span>
        </span>
      )}
      {FIELDS.map((k) => (
        <label key={k} style={{ ...row, fontSize: 12.5 }}>
          <span style={{ width: 120 }}>{names[k]}</span>
          <input
            style={input}
            className={k === 'aud' ? 'mono' : undefined}
            value={draft[k] ?? status?.[k] ?? ''}
            disabled={!status || busy}
            spellCheck={false}
            onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
          />
        </label>
      ))}
      <label style={{ ...row, fontSize: 12.5 }}>
        <span style={{ width: 120 }}>{t('remote.cf.token')}</span>
        <input
          style={input}
          type="password"
          autoComplete="off"
          value={draft.token ?? ''}
          placeholder={status?.tokenSet ? t('remote.cf.tokenSaved') : t('remote.cf.tokenPlaceholder')}
          disabled={!status || busy}
          onChange={(e) => setDraft((d) => ({ ...d, token: e.target.value }))}
        />
      </label>
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <span style={{ fontSize: 12, color: 'var(--text4)', lineHeight: 1.5 }}>
          {t('remote.cf.help', { service: `http://localhost:${status?.port ?? 47802}` })}
        </span>
        <button
          onClick={save}
          disabled={!status || busy}
          style={{
            height: 30,
            padding: '0 12px',
            borderRadius: 8,
            border: '1px solid var(--line2)',
            color: 'var(--text)',
            flexShrink: 0,
          }}
        >
          {t('remote.cf.save')}
        </button>
      </div>
    </div>
  )
}
