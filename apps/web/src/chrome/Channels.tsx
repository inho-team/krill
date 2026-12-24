import type { Rooms } from './rooms.js'
import { isPending, memberSession, type AgentSummary, type Member } from '@pitter/protocol'
import { createContext, useContext } from 'react'
import type { WorktreeRef } from '../api/store.js'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import { PlusIcon, SidePanelIcon } from '../theme/icons.js'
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
  openRoom: (id: string) => void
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
  onMember: (id: string) => void
  add: () => void
  close: () => void
}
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
  const chats = p.chats.filter((s) =>
    q ? matches([s.title, s.agent, s.lastMessage].join(' ')) : workspaceKey(s) === workspaceKey(p.selected),
  )
  const members = p.members.filter((m) => matches(m.name + ' ' + m.role))
  const current = (s: AgentSummary) => JSON.stringify([s.hostId, s.sessionId]) === p.active
  return (
    <div className="ch-list">
      <div className="ch-brand">
        Pitter
        <button aria-label={t('panel.closeLeft')} onClick={p.close}>
          <SidePanelIcon side="left" size={17} />
        </button>
      </div>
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
          onClick={() => p.openRoom(room.id)}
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
            title={m.role}
            aria-current={p.talking && m.id === p.rooms.dmId}
            onClick={() => p.onMember(m.id)}
          >
            <Avatar m={m} size={22} font={11} />
            <span>{m.name}</span>
            {p.toolWaiting?.has(m.id) && <i className="tool-wait" role="img" aria-label={t('tool.waiting')} />}
            {label && <small>{label}</small>}
          </button>
        )
      })}
      {!!spaces.length && (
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
      {!!chats.length && (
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
        const member = members.find((m) => m.session?.hostId === a.hostId && m.session.sessionId === a.sessionId)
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
