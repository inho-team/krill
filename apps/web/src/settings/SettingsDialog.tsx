import { ClosePrompts } from './ClosePrompts.js'
import { ACCENTS, type HostSummary, type PitterSettings, type RemoteStatus } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { sendKeys } from '../agent/send-shortcut.js'
import { QuickSettings } from './QuickSettings.js'
import { useEscape } from '../theme/useEscape.js'
import { useEffect, useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n, type Lang } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { CloseIcon } from '../theme/icons.js'
import { UsageCard } from './UsageBars.js'
import { DaemonsPanel } from './DaemonsPanel.js'
import { usePitterSettings } from './SettingsProvider.js'

export type SettingsSection = 'general' | 'quick' | 'ai' | 'daemons' | 'notifications'
const SECTIONS: SettingsSection[] = ['general', 'quick', 'ai', 'daemons', 'notifications']

type Props = {
  store: PitterStore
  section: SettingsSection
  onSection(s: SettingsSection): void
  onClose(): void
  /** 맥 창(true) 또는 등록한 폰(false). 폰은 잠금을 풀어야 기기와 접속을 관리한다. */
  local: boolean
  version: string
  hosts: HostSummary[]
  lang: Lang
  onLang(l: Lang): void
  client: Pick<PitterClient, 'remote' | 'daemon' | 'cliDevices' | 'unlock' | 'computer'>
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
  const touch = useCoarsePointer()
  const { section, onSection, onClose, version, hosts } = props
  const connected = hosts.some((h) => h.state === 'connected')
  useEscape(onClose)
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
        data-touch={touch || undefined}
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
            {section === 'quick' && <QuickSettings store={props.store} hosts={hosts} />}
            {section === 'ai' && <ConnectedAI hosts={hosts} />}
            {section === 'daemons' && <DaemonsPanel {...props} />}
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

const FONTS: { font: PitterSettings['terminalFont']; label: string }[] = [
  { font: 'system', label: '' },
  { font: 'jetbrains', label: 'JetBrains Mono' },
  { font: 'd2coding', label: 'D2Coding' },
]

function ChatBehavior() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const keys = sendKeys()
  const key = settings.chatSendShortcut === 'mod-enter' ? keys.alternate : keys['mod-enter']
  return (
    <>
      <Row title={t('settings.chatSendShortcut')}>
        <Segment
          value={settings.chatSendShortcut}
          options={(['enter', 'mod-enter', 'shift-enter'] as const).map((value) => ({ value, label: keys[value] }))}
          onPick={(chatSendShortcut) => void patch({ chatSendShortcut })}
        />
      </Row>
      <Row
        title={t('settings.chat')}
        desc={t(settings.chatQueueFollowUps ? 'settings.sendNowHint' : 'settings.queueHint', { key })}
      >
        <div style={{ display: 'grid', gap: 8 }}>
          <Check
            label={t('settings.chatQueueFollowUps')}
            checked={settings.chatQueueFollowUps}
            onChange={(chatQueueFollowUps) => void patch({ chatQueueFollowUps })}
          />
          <Check
            label={t('settings.promptSuggestions')}
            checked={settings.promptSuggestions}
            onChange={(promptSuggestions) => void patch({ promptSuggestions })}
          />
          <Check
            label={t('settings.markNewMessages')}
            checked={settings.markNewMessages}
            onChange={(markNewMessages) => void patch({ markNewMessages })}
          />
        </div>
      </Row>
    </>
  )
}

function General({ local, lang, onLang, client }: Props) {
  const { t } = useI18n()
  const dot = useCoarsePointer() ? 32 : 22
  const { settings, patch } = usePitterSettings()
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
              width: dot,
              height: dot,
              // 손가락 크기 규칙(44px)이 세로로만 늘리지 않게 한다.
              minHeight: dot,
              borderRadius: dot / 2,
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
      <Row title={t('settings.closing')}>
        <ClosePrompts />
      </Row>
      <ChatBehavior />
      <Row title={t('settings.linkClick')} desc={t('settings.linkClickHint')}>
        <select
          aria-label={t('settings.linkClick')}
          value={settings.terminalLinkClickBehavior}
          onChange={(e) =>
            void patch({ terminalLinkClickBehavior: e.target.value as PitterSettings['terminalLinkClickBehavior'] })
          }
          style={select}
        >
          <option value="actions">{t('settings.linkActions')}</option>
          <option value="open">{t('settings.linkOpen')}</option>
          <option value="none">{t('settings.linkNone')}</option>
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
              terminalFont: font as PitterSettings['terminalFont'],
              terminalSize: Number(size) as PitterSettings['terminalSize'],
            })
          }}
          style={select}
        >
          {FONTS.flatMap((f) =>
            ([12, 13, 14] as const).map((size) => (
              <option key={`${f.font}:${size}`} value={`${f.font}:${size}`}>
                {`${f.font === 'system' ? t('settings.systemFont') : f.label} · ${size}`}
              </option>
            )),
          )}
        </select>
      </Row>
      {local && <RestoreRow remote={client.remote} />}
    </div>
  )
}

/** 폰 크기 세션 복원(원격 설정 restoreMinutes·keepPhoneSize를 그대로 쓴다). */
function RestoreRow({ remote }: { remote: PitterClient['remote'] }) {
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
  const minutes = new Set([0, 5, status?.restoreMinutes ?? 5])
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
              {m === 0 ? t('settings.restore.now') : t('settings.restore.after', { n: m })}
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
  const { usage, settings, patch } = usePitterSettings()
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
            {u && !(u instanceof Error) && u.engines.map((e) => <UsageCard key={e.engine} e={e} />)}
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
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('settings.usageNote')}</span>
      </div>
      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('usage.loginHint')}</span>
    </>
  )
}

function Notifications() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const keys = ['needsYou', 'workDone', 'inbox', 'pushPr', 'bell', 'dnd'] as const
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
