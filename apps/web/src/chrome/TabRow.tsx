import { Pin } from 'lucide-react'
import { useEffect, useState, useRef, useLayoutEffect, type ReactNode } from 'react'
import type { AgentStatus, BrowserPage, Connection, Member } from '@pitter/protocol'
import { EngineMark } from '../agent/EngineMark.js'
import type { Tab } from '../api/store.js'
import type { PitterClient } from '../api/client.js'
import { SiteIcon } from '../browser/SiteIcon.js'
import { useI18n } from '../i18n/index.js'
import {
  AgentIcon,
  CloseIcon,
  ChevronDown,
  CubeIcon,
  DotsIcon,
  FileIcon,
  FolderIcon,
  GlobeIcon,
  LogIcon,
  MonitorIcon,
  PhoneIcon,
  PlusIcon,
  SoundIcon,
  TerminalIcon,
} from '../theme/icons.js'
import { useLongPress } from '../theme/long-press.js'
import './tab-row.css'
import { TabMarks } from './TabMarks.js'
import { sshHostOf } from '../api/terminal-id.js'
import { draggedTab, setDraggedTab } from './tab-drag.js'
import { useTabStrip } from './useTabStrip.js'
import { Avatar } from './AgentsPanel.js'
import { VIEWS } from '../views/view-look.js'

export function tabTitle(tab: Tab): string {
  if (tab.kind === 'file') return `${tab.path.split('/').at(-1) ?? tab.path}${tab.diff ? ' (diff)' : ''}`
  return tab.kind === 'terminal' ? (tab.panes[0]?.title ?? '') : tab.title
}

const tabHost = (tab: Tab) =>
  tab.kind === 'terminal'
    ? (tab.panes[0]?.hostId ?? '')
    : tab.kind === 'files' || tab.kind === 'remote-file'
      ? sshHostOf(tab.connectionId)
      : tab.kind === 'room' ||
          tab.kind === 'browser' ||
          tab.kind === 'space' ||
          tab.kind === 'log' ||
          tab.kind === 'scene' ||
          tab.kind === 'view'
        ? ''
        : tab.hostId

/** The bot a chat or direct message tab talks to. */
function botOf(tab: Tab, members: Member[]): Member | undefined {
  if (tab.kind === 'room') return members.find((m) => tab.roomId === `dm:${m.id}`)
  return tab.kind === 'agent' && tab.memberId ? members.find((m) => m.id === tab.memberId) : undefined
}

/** Bot과 하는 대화는 모델 대신 그 Bot의 아바타를 보인다. */
export const TabIcon = ({
  tab,
  size,
  members,
  site,
}: {
  tab: Tab
  size: number
  members: Member[]
  /** 브라우저 탭의 사이트 아이콘. */
  site?: { api: PitterClient['browser']; pages: Record<string, BrowserPage> } | undefined
}) => {
  if (site && tab.kind === 'browser') return <SiteIcon api={site.api} url={site.pages[tab.pageId]?.icon} size={size} />
  if (tab.kind === 'view') {
    const { Icon } = VIEWS[tab.view]
    return <Icon size={size} />
  }
  const bot = botOf(tab, members)
  if (bot) return <Avatar m={bot} size={size + 2} font={Math.round(size * 0.6)} />
  return tab.kind === 'agent' ? (
    tab.assistant ? (
      <AgentIcon size={size} />
    ) : (
      <EngineMark agent={tab.agent} size={size} />
    )
  ) : tab.kind === 'room' ? (
    <b aria-hidden>#</b>
  ) : tab.kind === 'files' ? (
    <FolderIcon size={size} />
  ) : tab.kind === 'file' || tab.kind === 'remote-file' ? (
    <FileIcon size={size} />
  ) : tab.kind === 'browser' || tab.kind === 'space' ? (
    <GlobeIcon size={size} />
  ) : tab.kind === 'device' ? (
    <PhoneIcon size={size} />
  ) : tab.kind === 'screen' ? (
    <MonitorIcon size={size} />
  ) : tab.kind === 'log' ? (
    <LogIcon size={size} />
  ) : tab.kind === 'scene' ? (
    <CubeIcon size={size} />
  ) : (
    <TerminalIcon size={size} />
  )
}

/** 소리를 내거나 꺼 둔 탭의 표시. 누르면 바꾼다. */
function TabSound({ page, onMute }: { page: BrowserPage | undefined; onMute: Props['onMute'] }) {
  const { t } = useI18n()
  if (!page?.audible && !page?.muted) return null
  const label = t(page.muted ? 'browser.unmute' : 'browser.mute')
  return (
    <span
      className="tab-sound"
      role="img"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        onMute?.(page.id, !page.muted)
      }}
    >
      <SoundIcon size={12} off={page.muted === true} />
    </span>
  )
}

type Props = {
  tabs: Tab[]
  members?: Member[]
  activeTabId: string | undefined
  onMove?(id: string, target: string, after: boolean): void
  onKeepFile?: ((id: string) => void) | undefined
  onActivate(id: string): void
  onClose(id: string): void
  onNewTab(): void
  onContextMenu?(id: string, x: number, y: number): void
  /** + 버튼 아래에 열린 메뉴(없으면 null). */
  menu: ReactNode
  /** 바깥을 누르면 + 메뉴를 닫는다. */
  onMenuDismiss?(): void
  /** 기기 이름은 탭 툴팁에만 쓴다. */
  hostNames?: Record<string, string>
  /** SSH 탭에 운영 표시와 주소를 보이는 데 쓴다. */
  servers?: Connection[]
  /** 에이전트 탭의 세션 상태(탭 id → 상태). */
  agentStatus?: Record<string, AgentStatus>
  /** 보지 않는 사이 벨이 울린 탭. */
  bells?: Record<string, true>
  /** 이름을 고치는 탭. */
  renaming?: string | undefined
  /** 두 번 누르면 이름을 고친다. */
  onRenameStart?(id: string): void
  /** title이 없으면 그만둔 것이다. */
  onRename?(id: string, title: string | undefined): void
  /** 저장하지 않은 글이 있는 탭 id. */
  unsaved?: string[]
  /** 브라우저 탭의 페이지(아이콘과 소리). */
  site?: { api: PitterClient['browser']; pages: Record<string, BrowserPage> } | undefined
  onMute?(pageId: string, on: boolean): void
  /** 행의 양 끝에 두는 단추(서랍 열기, 설정 등). */
  start?: ReactNode
  end?: ReactNode
}

/** 탭 자리에서 이름을 고친다. Enter나 다른 곳을 누르면 저장하고 Esc면 그만둔다. */
function RenameField({ name, onDone }: { name: string; onDone(title: string | undefined): void }) {
  const { t } = useI18n()
  const done = useRef(false)
  const finish = (title: string | undefined) => {
    if (done.current) return
    done.current = true
    onDone(title === name ? undefined : title)
  }
  return (
    <input
      className="tab-rename"
      aria-label={t('tabs.rename')}
      title={t('tabs.renameHint')}
      placeholder={t('tabs.renameHint')}
      defaultValue={name}
      maxLength={200}
      autoFocus
      draggable={false}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(undefined)
      }}
    />
  )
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
    onContextMenu,
    menu,
    hostNames = {},
    servers = [],
    agentStatus = {},
    unsaved = [],
    site,
    bells = {},
  } = props
  const { t } = useI18n()
  const [moreOpen, setMoreOpen] = useState(false)
  const longPress = useLongPress((x, y, el) => el.dataset.tab && onContextMenu?.(el.dataset.tab, x, y))
  const menuOpen = menu !== null
  const { strip, edges, overflow, scroll } = useTabStrip(
    activeTabId,
    tabs.findIndex((tab) => tab.id === activeTabId),
    tabs.length,
  )
  const [drop, setDrop] = useState<{ id: string; after: boolean }>()
  const add = useRef<HTMLDivElement>(null)
  const resetDrag = () => {
    setDraggedTab(undefined)
    setDrop(undefined)
  }
  useLayoutEffect(() => {
    const anchor = add.current
    if (!anchor || (!menuOpen && !moreOpen)) return
    const row = anchor.parentElement!
    // The new tab menu comes first. The tab list starts at the same height, so one measurement fits both.
    const popup = row.querySelector<HTMLElement>('[role=menu]')
    if (!popup) return
    const align = () => {
      const room = row.getBoundingClientRect().right - anchor.getBoundingClientRect().left
      anchor.style.setProperty('--menu-left', Math.min(0, room - popup.offsetWidth - 6) + 'px')
      // The bars above the tab row vary, so measure where the menu starts and end it 8px above the window bottom.
      const height = Math.max(0, window.innerHeight - popup.getBoundingClientRect().top - 8)
      row.style.setProperty('--menu-height', height + 'px')
    }
    align()
    // A height-only window resize does not change the size of the row.
    window.addEventListener('resize', align)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(align)
    observer?.observe(row)
    observer?.observe(popup)
    if (strip.current) observer?.observe(strip.current)
    return () => {
      window.removeEventListener('resize', align)
      observer?.disconnect()
    }
  }, [menuOpen, moreOpen, strip, overflow])
  const arrow = (left: boolean) => {
    const label = t(left ? 'tabs.scrollLeft' : 'tabs.scrollRight')
    return (
      <button
        className="tab-action strip-scroll"
        aria-label={label}
        title={label}
        disabled={left ? !edges.left : !edges.right}
        onClick={() => scroll(left ? -1 : 1)}
      >
        <ChevronDown size={14} style={{ transform: left ? 'rotate(90deg)' : 'rotate(-90deg)' }} />
      </button>
    )
  }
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
    <div className="workspace-tabs">
      {props.start}
      {overflow && arrow(true)}
      <div
        role="tablist"
        aria-label={t('tabs.list')}
        ref={strip}
        className="tab-strip"
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDrop(undefined)
        }}
      >
        {tabs.map((tab) => {
          const on = tab.id === activeTabId
          const preview = isPreview(tab, !!props.onKeepFile)
          const name = tabTitle(tab) || t('browser.newTab')
          const server = servers.find((c) => sshHostOf(c.id) === tabHost(tab))
          const host = server ? `${server.user}@${server.host}` : hostNames[tabHost(tab)]
          const page = tab.kind === 'browser' ? site?.pages[tab.pageId] : undefined
          return (
            <div
              key={tab.id}
              data-tab={tab.id}
              {...longPress}
              data-active={on}
              data-pinned={tab.pinned}
              data-production={server?.production || undefined}
              data-drop={dropSide(drop, tab.id)}
              draggable={!!props.onMove}
              onDragStart={(e) => {
                // 끌기가 시작된 뒤에 놓을 자리를 그린다. 바로 그리면 Chromium이 끌기를 그만둔다.
                setTimeout(() => setDraggedTab(tab.id))
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('application/x-pitter-tab', tab.id)
              }}
              onDragOver={(e) => {
                if (!draggedTab()) return
                e.preventDefault()
                const box = e.currentTarget.getBoundingClientRect()
                const after = e.clientX > box.left + box.width / 2
                if (draggedTab() === tab.id) setDrop(undefined)
                else if (drop?.id !== tab.id || drop.after !== after) setDrop({ id: tab.id, after })
                const el = strip.current!
                const bounds = el.getBoundingClientRect()
                if (e.clientX < bounds.left + 22) el.scrollLeft -= 24
                if (e.clientX > bounds.right - 22) el.scrollLeft += 24
              }}
              onDrop={(e) => {
                if (!draggedTab()) return
                e.preventDefault()
                const box = e.currentTarget.getBoundingClientRect()
                props.onMove?.(draggedTab()!, tab.id, e.clientX > box.left + box.width / 2)
                resetDrag()
              }}
              onDragEnd={resetDrag}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  // 고정한 탭은 가운데 단추로 닫지 않는다.
                  if (!tab.pinned) onClose(tab.id)
                }
              }}
            >
              {props.renaming === tab.id ? (
                <RenameField name={name} onDone={(title) => props.onRename?.(tab.id, title)} />
              ) : (
                <button
                  role="tab"
                  aria-description={preview ? t('tabs.preview') : undefined}
                  data-preview={preview || undefined}
                  onDoubleClick={() => {
                    if (preview) props.onKeepFile?.(tab.id)
                    else props.onRenameStart?.(tab.id)
                  }}
                  tabIndex={on ? 0 : -1}
                  aria-selected={on}
                  title={host && host !== name ? `${name} — ${host}` : name}
                  onClick={() => onActivate(tab.id)}
                  onKeyDown={(e) => {
                    if (preview && e.key === 'Enter') props.onKeepFile?.(tab.id)
                    if (e.altKey || e.metaKey || e.ctrlKey) return
                    const i = tabs.indexOf(tab)
                    if (e.key === 'Delete') {
                      e.preventDefault()
                      onClose(tab.id)
                      return
                    }
                    const offset = arrowOffset(e.key)
                    if (!offset && e.key !== 'Home' && e.key !== 'End') return
                    e.preventDefault()
                    if (e.shiftKey && offset) {
                      const target = tabs[i + offset]
                      if (target) props.onMove?.(tab.id, target.id, offset > 0)
                      return
                    }
                    const index =
                      e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? tabs.length - 1
                          : (i + offset + tabs.length) % tabs.length
                    strip.current
                      ?.querySelectorAll<HTMLButtonElement>('[role=tab]')
                      [index]?.focus({ preventScroll: true })
                    onActivate(tabs[index]!.id)
                  }}
                >
                  <TabIcon tab={tab} size={14} members={members} site={site} />
                  <span className="tab-label" style={preview ? { fontStyle: 'italic' } : undefined}>
                    {name}
                  </span>
                  <TabSound page={page} onMute={props.onMute} />
                  <TabMarks
                    tab={tab}
                    server={server}
                    status={agentStatus[tab.id]}
                    bell={bells[tab.id]}
                    unsaved={unsaved.includes(tab.id)}
                  />
                </button>
              )}
              <button
                aria-label={t('tabs.close', { name })}
                onClick={() => onClose(tab.id)}
                className="tab-close"
                title={t('tabs.close', { name })}
                onMouseDown={(e) => e.preventDefault()}
              >
                {tab.pinned && <Pin className="tab-pin" size={12} aria-hidden />}
                <CloseIcon size={12} />
              </button>
            </div>
          )
        })}
      </div>
      {overflow && arrow(false)}
      <div ref={add} className="tab-add" onMouseDown={(e) => e.stopPropagation()}>
        <button
          data-new-tab
          className="tab-action"
          aria-label={t('tabs.newLabel')}
          title={t('tabs.new')}
          aria-expanded={menuOpen}
          onClick={() => {
            setMoreOpen(false)
            onNewTab()
          }}
        >
          <PlusIcon size={14} />
        </button>
        {menu}
      </div>
      {(overflow || moreOpen) && (
        <div className="tab-actions" onMouseDown={(e) => e.stopPropagation()}>
          <button
            className="tab-action"
            aria-label={t('tabs.more')}
            title={t('tabs.more')}
            aria-expanded={moreOpen}
            onClick={() => {
              onMenuDismiss?.()
              setMoreOpen((o) => !o)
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
                right: 0,
                zIndex: 20,
                width: 260,
                maxHeight: 'var(--menu-height, calc(100dvh - 90px))',
                overflowY: 'auto',
                padding: 6,
                borderRadius: 10,
                background: 'var(--menu)',
                border: '1px solid var(--line3)',
                boxShadow: '0 12px 32px rgba(0,0,0,.5)',
              }}
            >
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
                    fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
                    color: tab.id === activeTabId ? 'var(--text)' : 'var(--text3)',
                  }}
                >
                  <TabIcon tab={tab} size={14} members={members} site={site} />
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
      )}
      {/* 탭이 가득 차도 창을 잡을 자리를 남긴다. */}
      <div className="tab-drag-space" />
      {props.end && <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{props.end}</div>}
    </div>
  )
}

function dropSide(drop: { id: string; after: boolean } | undefined, id: string) {
  if (drop?.id !== id) return undefined
  return drop.after ? 'after' : 'before'
}

function isPreview(tab: { kind: string; preview?: boolean }, canKeep: boolean) {
  return tab.kind === 'file' && tab.preview && canKeep
}
function arrowOffset(key: string) {
  return key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0
}
