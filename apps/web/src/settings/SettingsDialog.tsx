import { ACCENTS, type HostSummary, type KrillSettings, type RemoteStatus } from '@krill/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import type { KrillClient } from '../api/client.js'
import { useI18n, type Lang } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import { EngineHead, UsageBar } from './UsageBars.js'
import { CliDevice } from './CliDevice.js'
import { HostComputer } from './HostComputer.js'
import { DaemonLink } from './DaemonLink.js'
import { ScreenSwitch } from './ScreenSwitch.js'
import { useKrillSettings } from './SettingsProvider.js'

export type SettingsSection = 'general' | 'ai' | 'daemons' | 'notifications'
const SECTIONS: SettingsSection[] = ['general', 'ai', 'daemons', 'notifications']

type Props = {
  section: SettingsSection
  onSection(s: SettingsSection): void
  onClose(): void
  /** 맥 창(true) 또는 등록한 폰(false). 폰은 외부 접속·기기 추가를 못 한다. */
  local: boolean
  version: string
  hosts: HostSummary[]
  lang: Lang
  onLang(l: Lang): void
  remote: KrillClient['remote']
  daemon: KrillClient['daemon']
  cliDevices: KrillClient['cliDevices']
  computer: KrillClient['computer']
  onPairing(): void
  onConnectRemote(): void
}

const card = {
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
} as const
const select = {
  height: 32,
  borderRadius: 6,
  border: '1px solid var(--line2)',
  background: 'var(--bg)',
  color: 'var(--text)',
  padding: '0 8px',
  fontSize: 12.5,
} as const

/** 설정 대화상자(4.9절): 왼쪽 메뉴 220 + 오른쪽 섹션. */
export function SettingsDialog(props: Props) {
  const { t } = useI18n()
  const { section, onSection, onClose, version, hosts } = props
  const connected = hosts.some((h) => h.state === 'connected')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 45,
        background: 'rgba(0,0,0,.5)',
        padding: 32,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.title')}
        style={{
          width: '100%',
          maxWidth: 1040,
          height: '100%',
          maxHeight: 760,
          display: 'flex',
          overflow: 'hidden',
          borderRadius: 14,
          background: 'var(--panel)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
        }}
      >
        <nav
          style={{
            width: 220,
            flex: 'none',
            borderRight: '1px solid var(--line)',
            padding: '18px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px 14px' }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{t('settings.title')}</span>
          </div>
          {SECTIONS.map((s) => (
            <button
              key={s}
              aria-current={s === section ? 'page' : undefined}
              onClick={() => onSection(s)}
              style={{
                height: 34,
                padding: '0 12px',
                borderRadius: 8,
                fontSize: 13,
                textAlign: 'left',
                background: s === section ? 'var(--active)' : 'transparent',
                color: s === section ? 'var(--text)' : 'var(--text4)',
                fontWeight: s === section ? 600 : 400,
              }}
            >
              {t(`settings.${s}`)}
            </button>
          ))}
          <span className="mono" style={{ marginTop: 'auto', padding: '0 12px', fontSize: 11, color: 'var(--muted)' }}>
            {t('settings.footer', {
              version,
              state: t(connected ? 'settings.daemonConnected' : 'settings.daemonOffline'),
            })}
          </span>
        </nav>
        <section style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '16px 24px',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <span style={{ fontSize: 17, fontWeight: 600 }}>{t(`settings.${section}`)}</span>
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
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '20px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {section === 'general' && <General {...props} />}
            {section === 'ai' && <ConnectedAI hosts={hosts} />}
            {section === 'daemons' && <Daemons {...props} />}
            {section === 'notifications' && <Notifications />}
          </div>
        </section>
      </div>
    </div>
  )
}

function Row({ title, desc, children, last }: { title: string; desc?: string; children: ReactNode; last?: boolean }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        padding: '14px 16px',
        borderBottom: last ? 'none' : '1px solid var(--line)',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <span style={{ fontSize: 13.5, fontWeight: 500 }}>{title}</span>
        {desc && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{desc}</span>}
      </div>
      <div style={{ marginLeft: 'auto', flex: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>{children}</div>
    </div>
  )
}

/** 세그먼트 버튼 묶음(4.9절 Theme). */
export function Segment<T extends string>({
  value,
  options,
  onPick,
  big,
}: {
  value: T
  options: { value: T; label: string }[]
  onPick(v: T): void
  big?: boolean
}) {
  return (
    <div
      style={{
        display: 'flex',
        padding: 3,
        borderRadius: big ? 9 : 8,
        background: 'var(--bg)',
        border: '1px solid var(--line2)',
      }}
    >
      {options.map((o) => (
        <button
          key={o.value}
          aria-pressed={o.value === value}
          onClick={() => onPick(o.value)}
          style={{
            height: big ? 32 : 28,
            padding: big ? '0 14px' : '0 12px',
            borderRadius: big ? 7 : 6,
            fontSize: big ? 13 : 12,
            background: o.value === value ? 'var(--active)' : 'transparent',
            color: o.value === value ? 'var(--text)' : 'var(--text4)',
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const FONTS: { font: KrillSettings['terminalFont']; label: string }[] = [
  { font: 'jetbrains', label: 'JetBrains Mono' },
  { font: 'd2coding', label: 'D2Coding' },
]

function General({ local, lang, onLang, remote }: Props) {
  const { t } = useI18n()
  const { settings, patch } = useKrillSettings()
  return (
    <div style={card}>
      <Row title={t('settings.theme')} desc={t('settings.themeDesc')}>
        <Segment
          value={settings.theme}
          options={(['dark', 'light', 'system'] as const).map((v) => ({ value: v, label: t(`settings.theme.${v}`) }))}
          onPick={(theme) => void patch({ theme })}
        />
      </Row>
      <Row title={t('settings.accent')}>
        {ACCENTS.map((c) => (
          <button
            key={c}
            aria-label={`Accent ${c}`}
            aria-pressed={settings.accent === c}
            onClick={() => void patch({ accent: c })}
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              background: c,
              outline: settings.accent === c ? '2px solid var(--text)' : 'none',
              outlineOffset: 2,
            }}
          />
        ))}
      </Row>
      <Row title={t('settings.language')}>
        <select
          aria-label={t('settings.language')}
          value={lang}
          onChange={(e) => onLang(e.target.value as Lang)}
          style={select}
        >
          <option value="en">English</option>
          <option value="ko">한국어</option>
        </select>
      </Row>
      <Row
        title={t('settings.terminalFont')}
        {...(settings.terminalFont === 'd2coding' ? { desc: t('settings.d2codingNote') } : {})}
        last={!local}
      >
        <select
          aria-label={t('settings.terminalFont')}
          value={`${settings.terminalFont}:${settings.terminalSize}`}
          onChange={(e) => {
            const [font, size] = e.target.value.split(':')
            void patch({
              terminalFont: font as KrillSettings['terminalFont'],
              terminalSize: Number(size) as KrillSettings['terminalSize'],
            })
          }}
          style={select}
        >
          {FONTS.flatMap((f) =>
            ([12, 13, 14] as const).map((size) => (
              <option key={`${f.font}:${size}`} value={`${f.font}:${size}`}>
                {`${f.label} · ${size}`}
              </option>
            )),
          )}
        </select>
      </Row>
      {local && <RestoreRow remote={remote} />}
    </div>
  )
}

/** 폰 크기 세션 복원(원격 설정 restoreMinutes·keepPhoneSize를 그대로 쓴다). */
function RestoreRow({ remote }: { remote: KrillClient['remote'] }) {
  const { t } = useI18n()
  const [status, setStatus] = useState<RemoteStatus>()
  useEffect(() => {
    let live = true
    remote.status().then(
      (s) => live && setStatus(s),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [remote])
  const value = !status ? '' : status.keepPhoneSize ? 'keep' : String(status.restoreMinutes)
  const minutes = new Set([1, 5, status?.restoreMinutes ?? 5])
  return (
    <Row title={t('settings.restore')} desc={t('settings.restoreDesc')} last>
      <select
        aria-label={t('settings.restore')}
        value={value}
        disabled={!status}
        onChange={(e) => {
          const v = e.target.value
          const p = v === 'keep' ? { keepPhoneSize: true } : { keepPhoneSize: false, restoreMinutes: Number(v) }
          remote.patch(p).then(setStatus, () => undefined)
        }}
        style={select}
      >
        {[...minutes]
          .sort((a, b) => b - a)
          .map((m) => (
            <option key={m} value={String(m)}>
              {m === 1 ? t('settings.restore.now') : t('settings.restore.after', { n: m })}
            </option>
          ))}
        <option value="keep">{t('settings.restore.keep')}</option>
      </select>
    </Row>
  )
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

function ConnectedAI({ hosts }: { hosts: HostSummary[] }) {
  const { t } = useI18n()
  const { usage, settings, patch } = useKrillSettings()
  const live = hosts.filter((h) => h.state === 'connected')
  return (
    <>
      {live.map((h) => {
        const u = usage[h.id]
        return (
          <section key={h.id} aria-label={h.name} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {live.length > 1 && (
              <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' }}>
                {h.name}
              </span>
            )}
            {u === undefined && <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{t('usage.loading')}</span>}
            {u instanceof Error && (
              <div style={{ ...card, padding: 16, fontSize: 12.5, color: 'var(--redtext)' }}>{u.message}</div>
            )}
            {u && !(u instanceof Error) && u.engines.length === 0 && (
              <div style={{ ...card, padding: 16, fontSize: 12.5, color: 'var(--muted)' }}>{t('usage.none')}</div>
            )}
            {u &&
              !(u instanceof Error) &&
              u.engines.map((e) => (
                <div key={e.engine} style={{ ...card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <EngineHead e={e} size={36} />
                  {e.windows.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                      {e.windows.slice(0, 2).map((w) => (
                        <UsageBar key={w.kind} w={w} />
                      ))}
                    </div>
                  )}
                </div>
              ))}
          </section>
        )
      })}
      <div
        style={{
          padding: '14px 16px',
          borderRadius: 12,
          border: '1px solid var(--line)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <Check
          label={t('settings.alert80')}
          checked={settings.usage.alert80}
          onChange={(v) => void patch({ usage: { alert80: v } })}
        />
        <Check
          label={t('settings.handoff')}
          checked={settings.usage.handoff}
          onChange={(v) => void patch({ usage: { handoff: v } })}
        />
        <Check
          label={t('settings.stopAt50')}
          checked={settings.usage.stopAt50}
          onChange={(v) => void patch({ usage: { stopAt50: v } })}
        />
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('settings.laterNote')}</span>
      </div>
      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('usage.loginHint')}</span>
    </>
  )
}

function Daemons({ hosts, local, daemon, cliDevices, computer, onPairing, onConnectRemote }: Props) {
  const { t } = useI18n()
  const btn = {
    height: 32,
    padding: '0 12px',
    borderRadius: 6,
    border: '1px solid var(--line2)',
    fontSize: 12.5,
  } as const
  return (
    <div style={card}>
      {hosts.map((h, i) => {
        const ok = h.state === 'connected'
        const state = ok
          ? h.isLocal
            ? t('settings.running')
            : h.latencyMs !== undefined
              ? t('settings.hostConnected', { ms: h.latencyMs })
              : t('usage.connected')
          : h.state === 'connecting'
            ? t('settings.hostConnecting')
            : t('settings.hostOffline')
        return (
          <div
            key={h.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: '14px 16px',
              borderBottom: i < hosts.length - 1 || local ? '1px solid var(--line)' : 'none',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <span style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {h.isLocal ? `${t('settings.thisComputer')} · ${h.name}` : h.name}
                </span>
                {h.appVersion && (
                  <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {`orca ${h.appVersion}`}
                  </span>
                )}
              </div>
              <span
                style={{
                  marginLeft: 'auto',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: ok ? 'var(--green)' : 'var(--muted)',
                }}
              >
                <span
                  style={{ width: 6, height: 6, borderRadius: 3, background: ok ? 'var(--green)' : 'var(--muted2)' }}
                />
                {state}
              </span>
            </div>
            {local && <DaemonLink host={h} api={daemon} />}
            <ScreenSwitch host={h} {...(local ? { api: daemon } : {})} />
            {local && !h.isLocal && <CliDevice host={h} api={cliDevices} />}
            {local && <HostComputer host={h} api={computer} />}
          </div>
        )
      })}
      {local && (
        <div style={{ display: 'flex', gap: 8, padding: '14px 16px' }}>
          <button onClick={onConnectRemote} style={btn}>
            {t('settings.connectRemote')}
          </button>
          <button onClick={onPairing} style={btn}>
            {t('settings.pairingQr')}
          </button>
        </div>
      )}
    </div>
  )
}

function Notifications() {
  const { t } = useI18n()
  const { settings, patch } = useKrillSettings()
  const keys = ['needsYou', 'workDone', 'inbox', 'pushPr', 'dnd'] as const
  return (
    <div style={{ ...card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {keys.map((k) => (
        <Check
          key={k}
          label={t(`settings.notify.${k}`)}
          checked={settings.notify[k]}
          onChange={(v) => void patch({ notify: { [k]: v } })}
        />
      ))}
      <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>{t('settings.notify.where')}</span>
    </div>
  )
}
