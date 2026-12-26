import { useState, useRef, useEffect } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import {
  AgentIcon,
  BellIcon,
  BookIcon,
  WorkflowIcon,
  WorkIcon,
  CalendarIcon,
  FilmIcon,
  GearIcon,
  KanbanIcon,
  LayersIcon,
  PlugIcon,
  PhoneIcon,
  SearchIcon,
  ServerIcon,
} from '../theme/icons.js'

/** 레일이 차지하는 폭(테두리 포함). tokens.css의 .rail과 같은 값이다. */
export const RAIL_WIDTH = 48

export type LeftPanel = 'spaces' | 'agents' | 'connections'

type Props = {
  /** 지금 왼쪽에 보이는 패널. 서랍이 닫혀 있으면 없다. */
  panel: LeftPanel | undefined
  showTasksButton?: boolean
  onPlugins?: (() => void) | undefined
  showMobileButton?: boolean
  autoHide?: boolean
  needsYou: number
  onPanel(panel: LeftPanel): void
  onNeedsYou(): void
  onBoard(): void
  onAutomations?: (() => void) | undefined
  onCalendar(): void
  onVideos(): void
  /** 작업 현장을 보고 있다. */
  work: boolean
  onWork(): void
  onKnowledge(): void
  onPhone(): void
  onSettings(): void
  /** 빠른 이동(⌘K). */
  onMove(): void
}

/** 맨 왼쪽 앱 레일. 어느 화면에서나 큰 기능으로 바로 간다. */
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
        {p.showTasksButton !== false && (
          <RailButton screen="board" label={t('ticket.board')} onClick={p.onBoard}>
            <KanbanIcon size={20} stroke={1.75} />
          </RailButton>
        )}
        <RailButton screen="calendar" label={t('cal.title')} onClick={p.onCalendar}>
          <CalendarIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton screen="work" label={t('work.title')} on={p.work} onClick={p.onWork}>
          <WorkIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton screen="videos" label={t('video.title')} onClick={p.onVideos}>
          <FilmIcon size={20} stroke={1.75} />
        </RailButton>
        <RailButton screen="knowledge" label={t('knowledge.title')} onClick={p.onKnowledge}>
          <BookIcon size={20} stroke={1.75} />
        </RailButton>
        {p.onAutomations && (
          <RailButton screen="automations" label={t('settings.openAutomations')} onClick={p.onAutomations}>
            <WorkflowIcon size={20} stroke={1.75} />
          </RailButton>
        )}
        {p.onPlugins && (
          <RailButton label={t('settings.openPlugins')} onClick={p.onPlugins}>
            <PlugIcon size={20} stroke={1.75} />
          </RailButton>
        )}
        {p.showMobileButton !== false && (
          <RailButton screen="phone" label={t('remote.title')} onClick={p.onPhone}>
            <PhoneIcon size={20} stroke={1.75} />
          </RailButton>
        )}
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
