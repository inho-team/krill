import { type HostSummary } from '@pitter/protocol'
import { type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { type Lang } from '../i18n/index.js'
import { type SettingsSection } from './SettingsNav.js'
export type Props = {
  floating?: ReactNode
  section: SettingsSection
  onSection(s: SettingsSection): void
  onClose(): void
  /** The Mac window (true) or a registered phone (false). A phone must unlock to manage devices and access. */
  local: boolean
  version: string
  hosts: HostSummary[]
  lang: Lang
  onLang(l: Lang): void
  client: Pick<
    PitterClient,
    | 'settings'
    | 'remote'
    | 'adminLock'
    | 'devices'
    | 'daemon'
    | 'cliDevices'
    | 'unlock'
    | 'computer'
    | 'speech'
    | 'worktrees'
  >
  onPairing(): void
  onConnectRemote(): void
}

export const card = {
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
} as const
export const select = {
  height: 32,
  borderRadius: 6,
  border: '1px solid var(--line2)',
  background: 'var(--bg)',
  color: 'var(--text)',
  padding: '0 8px',
  fontSize: 12.5,
} as const

export function Row({
  title,
  desc,
  children,
  last,
}: {
  title: string
  desc?: string
  children: ReactNode
  last?: boolean
}) {
  return (
    <div
      className="settings-row"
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

/** A group of segment buttons (section 4.9 Theme). */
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
