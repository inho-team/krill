import { useState, useRef, useEffect } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { AgentIcon, BellIcon, GearIcon, LayersIcon, SearchIcon, ServerIcon } from '../theme/icons.js'

/** 레일이 차지하는 폭(테두리 포함). tokens.css의 .rail과 같은 값이다. */
export const RAIL_WIDTH = 48

export type LeftPanel = 'spaces' | 'agents' | 'connections'

type Props = {
  /** 지금 왼쪽에 보이는 패널. 서랍이 닫혀 있으면 없다. */
  panel: LeftPanel | undefined
  autoHide?: boolean
  needsYou: number
  onPanel(panel: LeftPanel): void
  onNeedsYou(): void
  onSettings(): void
  /** 빠른 이동(⌘K). */
  onMove(): void
}

/** 맨 왼쪽 앱 레일. 왼쪽 패널과 확인 필요, 빠른 이동, 설정만 둔다. 작업 화면은 탭으로 연다. */
export function AppRail(p: Props) {
  const { t } = useI18n()
  const [shown, reveal] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const edge = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!shown) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) reveal(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [shown])
  const rail = (
    <nav className="rail" aria-label={t('rail.label')}>
      <div className="rail-items">
        <RailButton label={t('channel.channels')} on={p.panel === 'spaces'} onClick={() => p.onPanel('spaces')}>
          <LayersIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton
          screen="bots"
          label={t('left.agents')}
          on={p.panel === 'agents'}
          onClick={() => p.onPanel('agents')}
        >
          <AgentIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton
          screen="connections"
          label={t('ssh.title')}
          on={p.panel === 'connections'}
          onClick={() => p.onPanel('connections')}
        >
          <ServerIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton
          label={p.needsYou > 0 ? t('header.needsYou', { count: p.needsYou }) : t('rail.needsNone')}
          disabled={p.needsYou === 0}
          onClick={p.onNeedsYou}
        >
          <BellIcon size={20} stroke={1.75} />
          {p.needsYou > 0 && <span className="rail-badge">{p.needsYou > 99 ? '99+' : p.needsYou}</span>}
        </RailButton>
        <span style={{ flex: 1 }} />
        <RailButton screen="search" label={t('move.title')} onClick={p.onMove}>
          <SearchIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton screen="settings" label={t('header.settings')} onClick={p.onSettings}>
          <GearIcon size={20} stroke={1.75} />
        </RailButton>
      </div>
    </nav>
  )
  if (!p.autoHide) return rail
  return (
    <div
      className="rail-auto"
      ref={root}
      onMouseLeave={() => {
        if (!root.current?.querySelector(':focus-visible')) reveal(false)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) reveal(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          reveal(false)
          edge.current?.focus()
        }
      }}
    >
      <button
        className="rail-edge"
        aria-label={t('settings.railShow')}
        aria-expanded={shown}
        ref={edge}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') reveal(true)
        }}
        onClick={() => {
          reveal(true)
          requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('nav button')?.focus())
        }}
      />
      {shown && rail}
    </div>
  )
}

function RailButton(p: {
  /** Name that screen capture clicks in any language (public/demo-screens.json). */
  screen?: string
  label: string
  on?: boolean
  disabled?: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <button
      className="rail-button"
      data-screen={p.screen}
      aria-label={p.label}
      title={p.label}
      disabled={p.disabled}
      onClick={p.onClick}
      {...(p.on === undefined ? {} : { 'aria-pressed': p.on })}
    >
      {p.children}
    </button>
  )
}
