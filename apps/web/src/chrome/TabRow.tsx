import { useEffect, useState, type ReactNode } from 'react'
import type { AgentStatus, Member } from '@pitter/protocol'
import { EngineMark } from '../agent/EngineMark.js'
import type { Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import {
  AgentIcon,
  CloseIcon,
  DotsIcon,
  FileIcon,
  GlobeIcon,
  MonitorIcon,
  PhoneIcon,
  PlusIcon,
  SplitIcon,
  TerminalIcon,
} from '../theme/icons.js'
import { useLongPress } from '../theme/long-press.js'
import { Avatar } from './AgentsPanel.js'

export function tabTitle(tab: Tab): string {
  if (tab.kind === 'file') return `${tab.path.split('/').at(-1) ?? tab.path}${tab.diff ? ' (diff)' : ''}`
  return tab.kind === 'terminal' ? (tab.panes[0]?.title ?? '') : tab.title
}

const tabHost = (tab: Tab) =>
  tab.kind === 'terminal'
    ? (tab.panes[0]?.hostId ?? '')
    : tab.kind === 'browser' || tab.kind === 'space'
      ? ''
      : tab.hostId

/** 에이전트 탭 점 색: 도움 필요는 빨강, 일하는 중은 강조색, 나머지는 점 없음. */
export function dotColor(status: AgentStatus | undefined): string | undefined {
  if (status === 'attention') return '#F2685E'
  if (status === 'working') return 'var(--accent)'
  return undefined
}

/** Bot과 하는 대화는 모델 대신 그 Bot의 아바타를 보인다. */
export const TabIcon = ({ tab, size, members }: { tab: Tab; size: number; members: Member[] }) => {
  const bot = tab.kind === 'agent' && tab.memberId ? members.find((m) => m.id === tab.memberId) : undefined
  if (bot) return <Avatar m={bot} size={size + 2} font={Math.round(size * 0.6)} />
  return tab.kind === 'agent' ? (
    tab.assistant ? (
      <AgentIcon size={size} />
    ) : (
      <EngineMark agent={tab.agent} size={size} />
    )
  ) : tab.kind === 'file' ? (
    <FileIcon size={size} />
  ) : tab.kind === 'browser' || tab.kind === 'space' ? (
    <GlobeIcon size={size} />
  ) : tab.kind === 'device' ? (
    <PhoneIcon size={size} />
  ) : tab.kind === 'screen' ? (
    <MonitorIcon size={size} />
  ) : (
    <TerminalIcon size={size} />
  )
}

type Props = {
  tabs: Tab[]
  members?: Member[]
  activeTabId: string | undefined
  onActivate(id: string): void
  onClose(id: string): void
  onNewTab(): void
  onSplitRight(): void
  onContextMenu?(id: string, x: number, y: number): void
  /** + 버튼 아래에 열린 메뉴(없으면 null). */
  menu: ReactNode
  /** 바깥을 누르면 + 메뉴를 닫는다. */
  onMenuDismiss?(): void
  /** 기기 이름은 탭 툴팁에만 쓴다. */
  hostNames?: Record<string, string>
  /** 에이전트 탭의 세션 상태(탭 id → 상태). */
  agentStatus?: Record<string, AgentStatus>
  /** 저장하지 않은 글이 있는 탭 id. */
  unsaved?: string[]
  /** 행의 양 끝에 두는 단추(서랍 열기, 설정 등). */
  start?: ReactNode
  end?: ReactNode
  /** 행이 창의 왼쪽·오른쪽 끝에 닿으면 창 단추 자리를 비운다. */
  atLeft?: boolean
  atRight?: boolean
}

/** 가운데 탭 행(h40, 01-design-mockup 4.0.4절). 창 맨 위에 있어 빈 곳을 끌면 창이 움직인다. */
export function TabRow(props: Props) {
  const {
    tabs,
    members = [],
    activeTabId,
    onActivate,
    onClose,
    onNewTab,
    onSplitRight,
    onContextMenu,
    menu,
    hostNames = {},
    agentStatus = {},
    unsaved = [],
  } = props
  const { t } = useI18n()
  const [moreOpen, setMoreOpen] = useState(false)
  const longPress = useLongPress((x, y, el) => el.dataset.tab && onContextMenu?.(el.dataset.tab, x, y))
  const menuOpen = menu !== null
  const { onMenuDismiss } = props
  // + 메뉴나 More tabs 목록이 열려 있을 때 바깥을 누르면 닫는다.
  useEffect(() => {
    if (!menuOpen && !moreOpen) return
    const close = () => {
      setMoreOpen(false)
      if (menuOpen) onMenuDismiss?.()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen, moreOpen, onMenuDismiss])
  return (
    <div
      className={[props.atLeft && 'titlebar-start', props.atRight && 'titlebar-end'].filter(Boolean).join(' ')}
      style={{
        boxSizing: 'content-box',
        position: 'relative',
        display: 'flex',
        alignItems: 'stretch',
        height: 40,
        flex: 'none',
        background: 'var(--panel)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      {props.start}
      <div role="tablist" style={{ display: 'flex', alignItems: 'stretch', minWidth: 0, overflow: 'hidden' }}>
        {tabs.map((tab) => {
          const on = tab.id === activeTabId
          const name = tabTitle(tab) || t('browser.newTab')
          const host = hostNames[tabHost(tab)]
          const dot = dotColor(agentStatus[tab.id])
          return (
            <div
              key={tab.id}
              data-tab={tab.id}
              {...longPress}
              style={{
                // 길게 누를 때 글자 선택과 iOS 기본 메뉴가 뜨지 않게 한다.
                userSelect: 'none',
                WebkitTouchCallout: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '0 8px 0 16px',
                maxWidth: 220,
                borderRight: '1px solid var(--line)',
                borderTop: `2px solid ${on ? 'var(--accent)' : 'transparent'}`,
                background: on ? 'var(--bg)' : 'transparent',
                color: on ? 'var(--text)' : 'var(--muted)',
              }}
            >
              <button
                role="tab"
                aria-selected={on}
                title={host && host !== name ? `${name} — ${host}` : name}
                onClick={() => onActivate(tab.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, height: '100%', fontSize: 12.5 }}
              >
                <TabIcon tab={tab} size={15} members={members} />
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
                {dot && (
                  <span
                    data-dot={agentStatus[tab.id]}
                    style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: dot }}
                  />
                )}
                {unsaved.includes(tab.id) && (
                  <span
                    role="img"
                    aria-label={t('file.unsaved')}
                    title={t('file.unsaved')}
                    style={{ width: 7, height: 7, flex: 'none', borderRadius: '50%', background: 'var(--text3)' }}
                  />
                )}
                {tab.kind === 'terminal' && tab.panes.length > 1 && (
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>{tab.panes.length}</span>
                )}
              </button>
              <button
                aria-label={t('tabs.close', { name })}
                onClick={() => onClose(tab.id)}
                style={{
                  width: 22,
                  height: 22,
                  flex: 'none',
                  borderRadius: 5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: on ? 'var(--text3)' : 'var(--muted3)',
                }}
              >
                <CloseIcon size={12} stroke={2.4} />
              </button>
            </div>
          )
        })}
      </div>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', padding: '0 10px' }}
      >
        <button
          aria-label={t('tabs.newLabel')}
          title={t('tabs.new')}
          aria-expanded={menu !== null}
          onClick={onNewTab}
          style={{
            width: 28,
            height: 28,
            borderRadius: 6,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text3)',
            background: menu ? 'var(--line)' : 'transparent',
          }}
        >
          <PlusIcon size={16} />
        </button>
        {menu}
      </div>
      {/* 탭이 가득 차도 창을 잡을 자리를 남긴다. */}
      <div style={{ flex: '1 0 24px' }} />
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px' }}
      >
        <button
          aria-label={t('tabs.splitRight')}
          title={t('tabs.splitRight')}
          onClick={onSplitRight}
          disabled={tabs.find((x) => x.id === activeTabId)?.kind !== 'terminal'}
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
          <SplitIcon size={16} />
        </button>
        <button
          aria-label={t('tabs.more')}
          title={t('tabs.more')}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((o) => !o)}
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
          <DotsIcon size={16} />
        </button>
        {moreOpen && (
          <div
            role="menu"
            style={{
              position: 'absolute',
              top: 38,
              right: 8,
              zIndex: 20,
              width: 260,
              padding: 6,
              borderRadius: 10,
              background: 'var(--menu)',
              border: '1px solid var(--line3)',
              boxShadow: '0 12px 32px rgba(0,0,0,.5)',
            }}
          >
            {tabs.length === 0 && (
              <div style={{ padding: '8px 10px', color: 'var(--muted)' }}>{t('tabs.moreEmpty')}</div>
            )}
            {tabs.map((tab) => (
              <button
                key={tab.id}
                role="menuitem"
                className="row"
                onClick={() => {
                  onActivate(tab.id)
                  setMoreOpen(false)
                }}
                style={{
                  width: '100%',
                  height: 30,
                  padding: '0 10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12.5,
                  color: tab.id === activeTabId ? 'var(--text)' : 'var(--text3)',
                }}
              >
                <TabIcon tab={tab} size={14} members={members} />
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    textAlign: 'left',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tabTitle(tab) || t('browser.newTab')}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {props.end && <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{props.end}</div>}
    </div>
  )
}
