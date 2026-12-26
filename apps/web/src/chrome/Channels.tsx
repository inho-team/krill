import { memberLabel } from '@pitter/protocol'
import type { Rooms } from './rooms.js'
import { isPending, memberOf, memberSession, type AgentSummary, type Member } from '@pitter/protocol'
import { createContext, useContext, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import type { WorktreeRef } from '../api/store.js'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import { dragOfRoom, setDraggedTab } from './tab-drag.js'
import { PlusIcon } from '../theme/icons.js'
import './channels.css'

export const Sender = createContext<{ agent: string; member: Member | undefined } | null>(null)
export function Byline({ self = false }: { self?: boolean }) {
  const sender = useContext(Sender)
  const { t } = useI18n()
  if (!sender) return null
  return (
    <div className="ch-by">
      {self ? (
        <span className="ch-face">{t('channel.me')[0]}</span>
      ) : sender.member ? (
        <Avatar m={sender.member} size={34} font={15} />
      ) : (
        <span className="ch-face">
          <EngineMark agent={sender.agent} size={21} />
        </span>
      )}
      {self ? t('channel.me') : (sender.member?.name ?? engineOf(sender.agent).name)}
    </div>
  )
}

type Props = {
  rooms: Rooms
  /** fresh opens a new tab. */
  openRoom: (id: string, fresh?: boolean) => void
  onRoomMenu: (id: string, x: number, y: number) => void
  talking: boolean
  spaces: (WorktreeRef & { label: string; name: string; host: string })[]
  selected: WorktreeRef | undefined
  agents: Record<string, AgentSummary[]>
  chats: AgentSummary[]
  members: Member[]
  /** 승인을 기다리는 도구가 있는 팀원. */
  toolWaiting?: Set<string>
  query: string
  active: string | undefined
  onSelect: (ref: WorktreeRef, chat?: AgentSummary) => void
  add: () => void
  addHost: () => void
  /** 찾는 중이 아닐 때 보일 기기·워크트리 트리. */
  children: ReactNode
}
/** 왼쪽 목록: 채널, 다이렉트 메시지, 공유 워크트리. 위쪽 검색으로 찾는 동안은 맞는 것만 한 줄씩 보인다. */
export function Channels(p: Props) {
  const { t } = useI18n()
  const q = p.query.trim().toLowerCase()
  const matches = (s: string) => s.toLowerCase().includes(q)
  const pending = p.rooms.data.runs.filter(isPending)
  const attention = new Set(pending.filter((x) => x.state === 'waiting').map((x) => x.messageId))
  const needs = new Set(p.rooms.data.messages.filter((m) => attention.has(m.id)).map((m) => m.roomId))
  const rooms = p.rooms.data.rooms.filter(
    (r) => matches(r.name) || (!!q && p.rooms.data.messages.some((m) => m.roomId === r.id && matches(m.text))),
  )
  const spaces = p.spaces.filter((s) => matches(s.label))
  const chats = p.chats.filter((s) => matches([s.title, s.agent, s.lastMessage].join(' ')))
  const members = p.members.filter((m) => matches(m.name + ' ' + m.role))
  /** Click opens the room, ⌘-click opens a new tab, and dragging opens it in a split where dropped. */
  const opens = (id: string) => ({
    draggable: true,
    onClick: (e: MouseEvent) => p.openRoom(id, e.metaKey || e.ctrlKey),
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault()
      p.onRoomMenu(id, e.clientX, e.clientY)
    },
    onDragStart: (e: DragEvent) => {
      // Draw the drop areas after the drag starts. Chromium cancels the drag if they appear at once.
      setTimeout(() => setDraggedTab(dragOfRoom(id)))
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('application/x-pitter-tab', dragOfRoom(id))
    },
    onDragEnd: () => setDraggedTab(undefined),
  })
  const current = (s: AgentSummary) => JSON.stringify([s.hostId, s.sessionId]) === p.active
  return (
    <>
      <div className="ch-list" data-searching={!!q || undefined}>
        <h3>
          {t('channel.channels')}
          <button aria-label={t('room.new')} onClick={() => p.rooms.edit({})}>
            <PlusIcon size={16} />
          </button>
        </h3>
        {rooms.map((room) => (
          <button
            className="ch-row"
            key={room.id}
            aria-pressed={p.talking && room.id === p.rooms.roomId}
            {...opens(room.id)}
          >
            <b>#</b>
            <span>{room.name}</span>
            <small>{needs.has(room.id) ? t('room.waiting') : room.participants.length}</small>
          </button>
        ))}
        {q && !rooms.length && !spaces.length && !chats.length && !members.length && <p>{t('channel.none')}</p>}
        <h3>
          {t('channel.dm')}
          <button aria-label={t('left.addMember')} onClick={p.add}>
            <PlusIcon size={16} />
          </button>
        </h3>
        {members.map((m) => {
          const a = memberSession(m, p.agents)
          const runs = pending.filter((r) => r.memberId === m.id)
          const label = runs.some((r) => r.state === 'waiting')
            ? t('room.waiting')
            : runs.length
              ? t('room.running') + ' ' + runs.length
              : a
                ? t(`agent.status.${a.status}`)
                : null
          return (
            <button
              className="ch-row"
              key={m.id}
              title={memberLabel(m)}
              aria-current={p.talking && m.id === p.rooms.dmId}
              {...opens('dm:' + m.id)}
            >
              <Avatar m={m} size={22} font={11} />
              <span>{memberLabel(m)}</span>
              {p.toolWaiting?.has(m.id) && <i className="tool-wait" role="img" aria-label={t('tool.waiting')} />}
              {label && <small>{label}</small>}
            </button>
          )
        })}
        {!!q && !!spaces.length && (
          <>
            <h3>{t('room.resources')}</h3>
            {spaces.map((s) => {
              const rows = p.agents[s.hostId]?.filter((a) => a.worktreeId === s.worktreeId) ?? []
              const count = rows.filter((a) => a.status === 'attention').length
              return (
                <button
                  className="ch-row"
                  key={workspaceKey(s)}
                  title={s.label}
                  aria-pressed={!p.talking && workspaceKey(s) === workspaceKey(p.selected)}
                  onClick={() => p.onSelect(s)}
                >
                  <b>›</b>
                  <span>{s.name}</span>
                  {p.spaces.some((x) => x.name === s.name && x.hostId !== s.hostId) && <small>{s.host}</small>}
                  {!!count && <strong aria-label={t('header.needsYou', { count })}>{count}</strong>}
                </button>
              )
            })}
          </>
        )}
        {!!q && !!chats.length && (
          <>
            <h3>{t('room.sessions')}</h3>
            {chats.map((a) => (
              <button
                className="ch-row"
                key={JSON.stringify([a.hostId, a.sessionId])}
                title={a.title + ' · ' + t(`agent.status.${a.status}`)}
                aria-current={current(a)}
                onClick={() => p.onSelect(a, a)}
              >
                <EngineMark agent={a.agent} size={17} />
                <span>{a.title || a.agent}</span>
                {a.status !== 'idle' && <small>{t(`agent.status.${a.status}`)}</small>}
              </button>
            ))}
          </>
        )}
      </div>
      {!q && (
        <>
          <div className="workspace-heading">
            <h2>{t('room.resources')}</h2>
            <button className="ch-add" aria-label={t('left.addSpace')} title={t('left.addSpace')} onClick={p.addHost}>
              <PlusIcon size={16} />
            </button>
          </div>
          {p.children}
        </>
      )}
    </>
  )
}

export function ThreadFeed({
  chats,
  members,
  spaces,
  selected,
  onSelect,
  create,
}: Pick<Props, 'chats' | 'members' | 'spaces' | 'selected' | 'onSelect'> & { create: () => void }) {
  const { t } = useI18n()
  const rows = chats.filter((a) => !selected || workspaceKey(a) === workspaceKey(selected))
  return (
    <section className="ch-feed">
      <h2>{t('channel.threads')}</h2>
      {rows.map((a) => {
        const member = memberOf(members, a)
        const space = spaces.find((s) => workspaceKey(s) === workspaceKey(a))
        return (
          <button key={JSON.stringify([a.hostId, a.sessionId])} onClick={() => onSelect(a, a)}>
            {member ? (
              <Avatar m={member} size={36} font={15} />
            ) : (
              <span className="ch-face">
                <EngineMark agent={a.agent} size={22} />
              </span>
            )}
            <span>
              <b>{member?.name ?? engineOf(a.agent).name}</b>{' '}
              <small>
                {t(`agent.status.${a.status}`)} {!selected && space && ' · # ' + space.name}
              </small>
              <span>{a.title}</span>
              {a.lastMessage && <span className="ch-preview">{a.lastMessage}</span>}
            </span>
          </button>
        )
      })}
      {!rows.length && <p>{t('channel.empty')}</p>}
      <button className="ch-create" onClick={create}>
        <PlusIcon size={16} />
        {t('tabs.newLabel')}
      </button>
    </section>
  )
}
