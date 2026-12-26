import { useCommandPicker } from '../agent/CommandPicker.js'
import { BotTools, type BotToolsClient } from './BotTools.js'
import {
  callTargets,
  isPending,
  mentions,
  type Member,
  type Workflow,
  type Team,
  type ChannelAccess,
  type ChannelMessage,
  type ChannelRef,
  type ChannelSession,
  type Room,
} from '@pitter/protocol'
import { useEffect, useState, useRef, useLayoutEffect, useMemo, type ReactNode } from 'react'
import { DialogFrame } from '../team/DialogFrame.js'
import { useI18n } from '../i18n/index.js'
import { Avatar } from './AgentsPanel.js'
import { workspaceKey } from './panel-routing.js'
import type { Rooms } from './rooms.js'
import { ArrowUpIcon, BackIcon, GearIcon, PlusIcon, TerminalIcon } from '../theme/icons.js'
import './rooms.css'

type Space = ChannelRef & { label: string }
type Props = {
  workflows: Workflow[]
  requestEdit?: (id: string, text: string) => void
  openProcess: (id: string) => void
  openTeamFlow: (id: string) => void
  teams: Team[]
  editTeam: (id: string) => void
  skills: () => Promise<{ name: string; description: string }[]>
  tools: BotToolsClient
  updateInstructions: (id: string, instructions: string) => Promise<unknown>
  rooms: Rooms
  members: Member[]
  spaces: Space[]
  selected: ChannelRef | undefined
  choose: (s: ChannelRef) => void
  openSession: (s: NonNullable<Member['session']>) => void
  editMember: (id: string) => void
  openRoom: (id: string) => void
  /** 제목 줄의 양 끝에 두는 단추(패널 열기, 새 탭). */
  start?: ReactNode
  end?: ReactNode
}
const labelFor = (spaces: Space[], ref: ChannelRef) =>
  spaces.find((x) => workspaceKey(x) === workspaceKey(ref))?.label ?? ref.worktreeId
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function RoomView(p: Props & { firstUse?: { connect(): void; ticket(): void; phone(): void } | undefined }) {
  const { rooms: r, members, spaces } = p
  const { data, room, dmId, roomId, thread } = r
  const { t, lang } = useI18n()
  const dm = members.find((m) => m.id === dmId)
  const participants = dm ? [dm] : members.filter((m) => room?.participants.some((x) => x.memberId === m.id))
  const lead = dm ?? participants.find((m) => m.id === room?.leadId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showRuns, setShowRuns] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const { skills } = p
  const commands = useMemo(
    () => async () => ({
      commands: (await skills()).map((s) => ({ kind: 'skill' as const, ...s })),
      pending: false,
    }),
    [skills],
  )
  const joined = participants.map((m) => m.id)
  const people = dm
    ? []
    : [
        { kind: 'team' as const, id: 'all', name: t('mention.everyone'), detail: t('mention.everyoneHelp') },
        ...callTargets({
          teams: p.teams.filter((x) => x.memberIds.some((id) => joined.includes(id))),
          members: participants,
        }),
      ]
  const menu = useCommandPicker(
    { agent: 'channel', hostId: 'channel', sessionId: 'channel', commands, people },
    input,
    r.draft,
    r.write,
    busy,
  )
  const log = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const { messages, byThread, byRun, jobs } = useMemo(() => {
    const messages = data.messages.filter((m) => m.roomId === roomId && (!thread || m.threadId === thread))
    const byThread = new Map<string, ChannelMessage[]>()
    for (const m of messages) {
      if (m.id === m.threadId) continue
      const list = byThread.get(m.threadId) ?? []
      list.push(m)
      byThread.set(m.threadId, list)
    }
    const byRun = new Map(data.runs.map((r) => [r.id, r]))
    const jobs = new Map<string, typeof data.runs>()
    for (const run of data.runs) {
      if (run.state === 'done' && !run.flow) continue
      const list = jobs.get(run.messageId) ?? []
      list.push(run)
      jobs.set(run.messageId, list)
    }
    return { messages, byThread, byRun, jobs }
  }, [data, roomId, thread])
  const bindings = data.sessions.filter((s) => s.roomId === roomId && (!thread || s.threadId === thread))
  const last = messages.at(-1)
  useLayoutEffect(() => {
    stick.current = true
  }, [thread, roomId])
  useLayoutEffect(() => {
    const el = log.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [last?.id, thread, roomId])
  const prior = data.runs.find((run) => run.messageId === thread)
  const [chatOnly, setChatOnly] = useState(false)
  const at = dm
    ? prior
      ? (prior.ref ?? undefined)
      : chatOnly
        ? undefined
        : (p.selected ?? spaces.find((s) => workspaceKey(s) === workspaceKey(dm.session ?? dm.works?.[0])) ?? spaces[0])
    : undefined
  const send = async () => {
    if (!roomId || !r.draft.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      if (r.draft.trim().startsWith('/워크플로우')) {
        const command = r.draft.trim().slice('/워크플로우'.length).trim()
        const matches = p.workflows
          .filter((w) => command.startsWith(w.name + ' '))
          .sort((a, b) => b.name.length - a.name.length)
        const w = matches[0]
        if (!w || matches[1]?.name === w.name || !p.requestEdit)
          throw new Error('채팅에 /워크플로우 절차명 수정할 내용을 입력하세요. 이름이 겹치면 편집기에서 수정하세요.')
        p.requestEdit(w.id, command.slice(w.name.length).trim())
        r.write('')
        return
      }
      await r.act({
        kind: 'post',
        id: crypto.randomUUID(),
        roomId,
        text: r.draft.trim(),
        threadId: thread,
        dmRef: at && { hostId: at.hostId, worktreeId: at.worktreeId },
      })
      r.write('')
      stick.current = true
      requestAnimationFrame(() => input.current?.focus())
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const [targets, setTargets] = useState<Record<string, string>>({})
  const target = (id: string) => spaces.find((s) => workspaceKey(s) === targets[id])
  const chooseFlow = async (runId: string, workflowId: string | null, space?: Space) => {
    setError('')
    try {
      await r.act({
        kind: 'choose',
        runId,
        workflowId,
        workspace: space && { hostId: space.hostId, worktreeId: space.worktreeId },
      })
    } catch (e) {
      setError(errorText(e))
    }
  }
  function line(msg: ChannelMessage) {
    const author = participants.find((m) => m.id === msg.author)
    const run = msg.runId ? byRun.get(msg.runId) : undefined
    const session = run && bindings.find((s) => s.sessionId === run.sessionId)
    const runs = jobs.get(msg.id) ?? []
    return (
      <article key={msg.id} className="room-line">
        {author ? (
          <button className="room-face" onClick={() => r.edit({ person: author.id })} aria-label={author.name}>
            <Avatar m={author} size={36} font={16} />
          </button>
        ) : (
          <span className="ch-face">{(msg.name || t('channel.me'))[0]}</span>
        )}
        <div>
          <b>{msg.name || t('channel.me')}</b>{' '}
          <time dateTime={new Date(msg.at).toISOString()} title={new Date(msg.at).toLocaleString(lang)}>
            {new Date(msg.at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })}
          </time>
          <div className="room-text">{msg.text}</div>
          {!!msg.unassigned?.length && (
            <small>
              {t('room.recorded', {
                names: msg.unassigned.map((id) => members.find((m) => m.id === id)?.name).join(', '),
              })}
            </small>
          )}
          {session && (
            <button className="room-link" onClick={() => p.openSession(session)}>
              <TerminalIcon size={13} />
              {t('room.details')} · {labelFor(spaces, session)}
            </button>
          )}
          {runs.map((x) => {
            const s = bindings.find((b) => b.sessionId === x.sessionId)
            const selectedTree = x.recheck
              ? spaces.find((o) => workspaceKey(o) === workspaceKey(x.ref ?? undefined))
              : target(x.id)
            return (
              <div className="room-run" key={x.id} data-state={x.state}>
                {x.flow ? (
                  <button
                    className="room-link"
                    disabled={!p.workflows.some((w) => w.id === x.flow?.id)}
                    onClick={() => p.openProcess(x.flow!.id)}
                  >
                    {x.flow.name} #{x.flow.number} · {t(`room.${x.state}`)} {x.flow.step}
                  </button>
                ) : x.routing ? (
                  t('room.route')
                ) : x.choices ? (
                  t('room.pickFlow')
                ) : (
                  <>
                    {members.find((m) => m.id === x.memberId)?.name} · {t(`room.${x.state}`)}
                  </>
                )}{' '}
                {x.reason}
                {thread &&
                  msg.id === thread &&
                  x.flow &&
                  x.ref &&
                  ['done', 'failed'].includes(x.state) &&
                  p.workflows.some(
                    (w) =>
                      w.id === x.flow?.id &&
                      w.on &&
                      w.nodes.some(
                        (n) =>
                          Array.isArray(n.config.reviewTargets) &&
                          n.config.reviewTargets.length &&
                          !w.edges.some((e) => e.from === n.id),
                      ),
                  ) && (
                    <button
                      className="room-link"
                      onClick={() => {
                        r.write('/재검수 ' + r.draft.replace(/^\/재검수\s*/, ''))
                        input.current?.focus()
                      }}
                    >
                      재검수 요청
                    </button>
                  )}
                {x.choices && (
                  <div className="room-choices">
                    {x.recheck && <span>{selectedTree?.label ?? '기존 워크트리를 다시 연결하세요.'}</span>}
                    {!x.recheck &&
                      x.choices.some((w) => w.work) &&
                      (spaces.length ? (
                        <label>
                          모든 작업 단계에서 사용할 워크트리{' '}
                          <select
                            value={targets[x.id] ?? ''}
                            onChange={(e) => setTargets({ ...targets, [x.id]: e.target.value })}
                          >
                            <option value="">워크트리를 선택하세요</option>
                            {spaces.map((s) => (
                              <option key={workspaceKey(s)} value={workspaceKey(s)}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <span>파일 작업을 하려면 스페이스를 연결하세요.</span>
                      ))}
                    {x.choices.map((w) => (
                      <button
                        key={w.id}
                        disabled={w.work && !selectedTree}
                        onClick={() => void chooseFlow(x.id, w.id, w.work ? selectedTree : undefined)}
                      >
                        {w.name}
                        {w.approval ? ' · ' + t('room.approval') : ''}
                      </button>
                    ))}
                    <button onClick={() => void chooseFlow(x.id, null)}>{x.recheck ? '취소' : t('room.direct')}</button>
                  </div>
                )}
                {s && (
                  <button className="room-link" onClick={() => p.openSession(s)}>
                    {t('room.details')}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </article>
    )
  }
  if (!room && !dm)
    return (
      <>
        <div className="ch-head">
          {p.start}
          <span style={{ flex: 1 }} />
          {p.end}
        </div>
        <div className="room-empty">
          {p.firstUse && !r.error ? (
            <div className="room-start">
              <h2>{t('room.start')}</h2>
              <button onClick={() => r.edit({})}>{t('room.new')}</button>
              <span>{t('room.startChannel')}</span>
              <button onClick={p.firstUse.ticket}>{t('ticket.new')}</button>
              <span>{t('room.startTicket')}</span>
              <button onClick={p.firstUse.connect}>{t('empty.connectThisMac')}</button>
              <span>{t('room.startMac')}</span>
              <button onClick={p.firstUse.phone}>{t('remote.title')}</button>
              <span>{t('room.startPhone')}</span>
            </div>
          ) : (
            <>
              {r.error ? t('room.offline') : t('room.welcome')}
              <button onClick={() => r.edit({})}>{t('room.new')}</button>
            </>
          )}
        </div>
      </>
    )
  const title = dm ? dm.name : '# ' + room?.name
  const root = messages.find((m) => m.id === thread)
  const explicit = dm ? [] : mentions(r.draft, participants, false, p.teams)
  const recipients = explicit.length ? explicit : (root?.targets ?? (lead ? [lead.id] : []))
  const missing = recipients.filter((id) => (dm ? !at : !room?.participants.find((x) => x.memberId === id)?.ref))
  return (
    <>
      <div className="ch-head">
        {p.start}
        {thread && (
          <button title={t('room.back')} onClick={() => r.reply(undefined)}>
            <BackIcon size={18} />
          </button>
        )}
        <button className="ch-title" onClick={() => r.edit(dm ? { person: dm.id } : { room: room!.id })}>
          {title}
          {thread ? ' / ' + t('room.thread') : ''}
        </button>
        <div className="room-people">
          {participants.slice(0, 5).map((m) => (
            <button key={m.id} title={m.name} aria-label={m.name} onClick={() => r.edit({ person: m.id })}>
              <Avatar m={m} size={26} font={12} />
            </button>
          ))}
        </div>
        <button title={t('room.configure')} onClick={() => r.edit(dm ? { person: dm.id } : { room: room!.id })}>
          <GearIcon size={17} />
        </button>
        {p.end}
      </div>
      <div className="room-meta">
        {lead && (
          <span>
            {t('room.lead')} · {lead.name}
          </span>
        )}
        {p.teams
          .filter((team) => lead && team.memberIds.includes(lead.id))
          .map((team) => (
            <span key={team.id} style={{ display: 'inline-flex', gap: 16 }}>
              <button onClick={() => p.editTeam(team.id)}>
                <GearIcon size={14} /> {team.name} · {t('room.teamSettings')}
              </button>
              <button onClick={() => p.openTeamFlow(team.id)}>{t('wf.center')}</button>
            </span>
          ))}
        {dm && spaces.length ? (
          <select
            aria-label={t('room.space')}
            disabled={!!thread}
            value={at ? workspaceKey(at) : ''}
            onChange={(e) => {
              const s = spaces.find((x) => workspaceKey(x) === e.target.value)
              setChatOnly(!s)
              if (s) p.choose(s)
            }}
          >
            <option value="">{t('room.unassigned')}</option>
            {at && !spaces.some((s) => workspaceKey(s) === workspaceKey(at)) && (
              <option value={at ? workspaceKey(at) : ''}>{at.worktreeId}</option>
            )}
            {spaces.map((x) => (
              <option key={workspaceKey(x)} value={workspaceKey(x)}>
                {x.label}
              </option>
            ))}
          </select>
        ) : (
          room && (
            <button onClick={() => r.edit({ room: room.id })}>
              {t('room.space')} · {new Set(room.participants.flatMap((x) => (x.ref ? [workspaceKey(x.ref)] : []))).size}
            </button>
          )
        )}
        <button aria-expanded={showRuns} onClick={() => setShowRuns(!showRuns)}>
          {t('room.sessions')} · {bindings.length}
        </button>
      </div>
      {showRuns && (
        <div className="room-sessions">
          {!bindings.length && <p>{t('room.noSessions')}</p>}
          {bindings
            .slice()
            .reverse()
            .map((s) => {
              const run = data.runs.findLast((x) => x.sessionId === s.sessionId)
              return (
                <button key={s.sessionId} onClick={() => p.openSession(s)}>
                  <b>{members.find((m) => m.id === s.memberId)?.name ?? s.agent}</b>
                  <span>{data.messages.find((m) => m.id === s.threadId)?.text.slice(0, 60)}</span>
                  <small>
                    {[s.model ?? s.agent, s.effort, labelFor(spaces, s), run && t(`room.${run.state}`)]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </button>
              )
            })}
        </div>
      )}
      {r.error && <div role="alert">{t('room.offline')}</div>}
      <div
        role="log"
        className="room-log"
        ref={log}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72
        }}
      >
        {!messages.length && (
          <div className="room-intro">
            <h2>{title}</h2>
            {p.workflows.some(
              (w) =>
                w.on &&
                w.chatRule &&
                lead &&
                (w.scope === 'member'
                  ? w.ownerId === lead.id
                  : p.teams.some((team) => team.id === w.ownerId && team.memberIds.includes(lead.id))),
            ) && <p>{t('room.routeHelp')}</p>}
            <p>{dm ? dm.role : t('room.help', { name: lead?.name ?? '…' })}</p>
          </div>
        )}
        {thread
          ? messages.map(line)
          : messages
              .filter((m) => m.threadId === m.id)
              .map((m) => {
                const replies = byThread.get(m.id) ?? []
                const firstReplies = replies.filter((a) => a.runId && byRun.get(a.runId)?.origin === m.id)
                return (
                  <section key={m.id}>
                    {line(m)}
                    {firstReplies.map(line)}
                    <button className="room-thread" onClick={() => r.reply(m.id)}>
                      {replies.length ? t('room.replies', { count: replies.length }) : t('room.reply')}
                    </button>
                  </section>
                )
              })}
      </div>
      <form
        className="room-compose"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {error && <div role="alert">{error}</div>}
        {missing.length > 0 && (
          <small>
            {t('room.recordOnly', { names: missing.map((id) => members.find((m) => m.id === id)?.name).join(', ') })}
          </small>
        )}
        {menu.menu}
        <textarea
          ref={input}
          aria-label={t('room.message')}
          placeholder={thread ? t('room.reply') : t('room.placeholder', { name: title })}
          maxLength={16000}
          value={r.draft}
          readOnly={busy}
          {...menu.aria}
          onChange={(e) => {
            r.write(e.target.value)
            menu.update(e.currentTarget)
          }}
          onSelect={(e) => {
            if (!(e.nativeEvent as InputEvent).isComposing) menu.update(e.currentTarget)
          }}
          onCompositionStart={menu.dismiss}
          onCompositionEnd={(e) => menu.update(e.currentTarget)}
          onBlur={menu.dismiss}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || menu.key(e)) return
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <div>
          {!dm && (
            <button
              type="button"
              title={t('room.mention')}
              onClick={() => {
                const el = input.current
                if (!el || busy) return
                // 커서 자리에 @를 넣어 직접 쓴 것과 같은 목록을 연다.
                const at = el.selectionStart
                const lead = at && !/\s/.test(r.draft[at - 1]!) ? ' @' : '@'
                r.write(r.draft.slice(0, at) + lead + r.draft.slice(el.selectionEnd))
                requestAnimationFrame(() => {
                  el.focus()
                  el.setSelectionRange(at + lead.length, at + lead.length)
                  menu.update(el)
                })
              }}
            >
              @
            </button>
          )}
          <small>
            {recipients.map((id) => members.find((m) => m.id === id)?.name).join(', ')} ·{' '}
            {t(thread ? 'room.thread' : 'room.newThread')}
          </small>
          <button className="room-send" type="submit" disabled={busy || !r.draft.trim()} aria-label={t('agent.send')}>
            <ArrowUpIcon size={18} />
          </button>
        </div>
      </form>
    </>
  )
}

export function RoomDialog(p: Props) {
  const d = p.rooms.dialog!
  const member = p.members.find((m) => m.id === d.person)
  if (member) return <Profile {...p} member={member} />
  return <Configure {...p} room={p.rooms.data.rooms.find((r) => r.id === d.room)} />
}

function Configure(p: Props & { room: Room | undefined }) {
  const { room, rooms: r, members, spaces } = p
  const { t } = useI18n()
  const [name, setName] = useState(room?.name ?? '')
  const sole = !room && members.length === 1 ? members[0] : undefined
  const [lead, setLead] = useState(room?.leadId ?? sole?.id ?? '')
  const [refs, setRefs] = useState(() => {
    const initial = new Map(room?.participants.map((x) => [x.memberId, x.ref]))
    if (sole) initial.set(sole.id, null)
    return initial
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => r.edit(undefined)
  const save = async () => {
    setBusy(true)
    try {
      const participants = members.flatMap((m) => {
        const ref = refs.get(m.id)
        return refs.has(m.id)
          ? [{ memberId: m.id, ref: ref ? { hostId: ref.hostId, worktreeId: ref.worktreeId } : null }]
          : []
      })
      const result = await r.act({ kind: 'room', id: room?.id, room: { name, leadId: lead, participants } })
      p.openRoom(room?.id ?? result.rooms.at(-1)!.id)
      close()
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }
  return (
    <DialogFrame
      title={t(room ? 'room.configure' : 'room.new')}
      maxWidth={590}
      zIndex={60}
      onClose={close}
      footer={
        <button className="room-save" disabled={busy || !name.trim() || !refs.has(lead)} onClick={() => void save()}>
          {t('room.save')}
        </button>
      }
    >
      <div className="room-form">
        <label>
          {t('room.name')} {t('teamDlg.required')}
          <input required value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
        </label>
        <p>
          {t('room.selectLead')} {t('room.assign')}
        </p>
        {members.map((m) => {
          const at = refs.get(m.id)
          return (
            <div className="room-person" key={m.id}>
              <label>
                <input
                  type="checkbox"
                  checked={refs.has(m.id)}
                  onChange={(e) => {
                    const next = new Map(refs)
                    if (e.target.checked) {
                      next.set(m.id, p.selected ?? spaces[0] ?? null)
                      if (!refs.has(lead)) setLead(m.id)
                    } else {
                      next.delete(m.id)
                      if (lead === m.id) setLead([...next.keys()][0] ?? '')
                    }
                    setRefs(next)
                  }}
                />
                <Avatar m={m} size={22} font={11} />
                {m.name}
              </label>
              {refs.has(m.id) && (
                <select
                  value={at ? workspaceKey(at) : ''}
                  aria-label={m.name + ' ' + t('room.space')}
                  onChange={(e) =>
                    setRefs(new Map(refs).set(m.id, spaces.find((s) => workspaceKey(s) === e.target.value) ?? null))
                  }
                >
                  <option value="">{t('room.unassigned')}</option>
                  {at && !spaces.some((s) => workspaceKey(s) === workspaceKey(at)) && (
                    <option value={at ? workspaceKey(at) : ''}>{at.worktreeId}</option>
                  )}
                  {spaces.map((s) => (
                    <option key={workspaceKey(s)} value={workspaceKey(s)}>
                      {s.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )
        })}
        {!members.length && (
          <button
            onClick={() => {
              close()
              p.editMember('new')
            }}
          >
            {t('left.addMember')}
          </button>
        )}
        {!spaces.length && <p>{t('room.noSpace')}</p>}
        <label>
          {t('room.lead')} {t('teamDlg.required')}
          <select required value={lead} onChange={(e) => setLead(e.target.value)}>
            {members
              .filter((m) => refs.has(m.id))
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </label>
        {error && <div role="alert">{error}</div>}
      </div>
    </DialogFrame>
  )
}
function Profile(p: Props & { member: Member }) {
  const { rooms: r, member: m } = p
  const { t } = useI18n()
  const profile = r.data.profiles.find((x) => x.memberId === m.id)
  const [instructions, setInstructions] = useState(m.instructions)
  const [selected, setSelected] = useState(profile?.skills ?? [])
  const [search, setSearch] = useState('')
  const [catalog, setCatalog] = useState<Awaited<ReturnType<Props['skills']>>>([])
  const [access, setAccess] = useState<ChannelAccess | undefined>(profile?.access)
  const [effort, setEffort] = useState(profile?.effort ?? '')
  const [limit, setLimit] = useState(profile?.limit ?? 3)
  const [error, setError] = useState('')
  const skills = p.skills
  useEffect(() => {
    void skills().then(setCatalog, (e) => setError(errorText(e)))
  }, [skills])
  const close = () => r.edit(undefined)
  const sessions = r.data.sessions.filter((s) => s.memberId === m.id)
  const save = async () => {
    try {
      if (instructions !== m.instructions) await p.updateInstructions(m.id, instructions)
      await r.act({ kind: 'profile', skills: selected, memberId: m.id, limit, effort, access })
      close()
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <DialogFrame
      title={m.name}
      maxWidth={520}
      zIndex={60}
      onClose={close}
      footer={
        <button className="room-save" onClick={() => void save()}>
          {t('room.save')}
        </button>
      }
    >
      <div className="room-form">
        <div className="room-person">
          <Avatar m={m} size={40} font={17} />
          <b>
            {m.role} · {m.engine} · {m.model || t('agent.modelDefault')}
          </b>
        </div>
        <button
          onClick={() => {
            close()
            p.editMember(m.id)
          }}
        >
          {t('room.model')}
        </button>
        <label className="bot-text">
          {t('room.instructions')}
          <textarea rows={5} maxLength={8000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        </label>
        <div className="bot-skills">
          <b>
            {t('room.skills')} · {selected.length} / 16
          </b>
          <div className="bot-assigned">
            {selected.map((name) => (
              <button key={name} onClick={() => setSelected(selected.filter((n) => n !== name))}>
                {name} ×
              </button>
            ))}
          </div>
          <input
            type="search"
            placeholder={t('room.skillSearch')}
            aria-label={t('room.skillSearch')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="bot-catalog">
            {catalog
              .filter((x) => (x.name + ' ' + x.description).toLowerCase().includes(search.trim().toLowerCase()))
              .map((x) => (
                <label key={x.name}>
                  <input
                    type="checkbox"
                    checked={selected.includes(x.name)}
                    disabled={!selected.includes(x.name) && selected.length >= 16}
                    onChange={(e) =>
                      setSelected(e.target.checked ? [...selected, x.name] : selected.filter((n) => n !== x.name))
                    }
                  />
                  <span>
                    {x.name}
                    <small>{x.description}</small>
                  </span>
                </label>
              ))}
          </div>
        </div>
        <BotTools memberId={m.id} client={p.tools} members={p.members} />
        <label>
          {t('agent.effort')}
          <input
            value={effort}
            placeholder={t('room.default')}
            maxLength={50}
            onChange={(e) => setEffort(e.target.value)}
          />
        </label>
        <label>
          {t('agent.permissions')}
          <select
            value={access ?? ''}
            onChange={(e) => setAccess((e.target.value || undefined) as ChannelAccess | undefined)}
          >
            <option value="">{t('room.default')}</option>
            {(['ask', 'accept-edits', 'auto'] as const).map((a) => (
              <option key={a} value={a}>
                {t(`perm.${a}`)}
              </option>
            ))}
          </select>
        </label>
        <p>{access ? t(`perm.${access}.body`) : t('perm.defaultNote')}</p>
        <label>
          {t('room.limit')}
          <input type="number" min={1} max={16} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
        </label>
        <button
          onClick={() => {
            close()
            p.openRoom('dm:' + m.id)
          }}
        >
          <PlusIcon size={14} />
          {t('room.dm')}
        </button>
        <h3>
          {t('room.sessions')} · {r.data.runs.filter((x) => x.memberId === m.id && isPending(x)).length}{' '}
          {t('room.running')}
        </h3>
        {[...(m.session ? [m.session] : []), ...(m.works ?? [])].map((s) => (
          <button
            key={JSON.stringify([s.hostId, s.sessionId])}
            onClick={() => {
              close()
              p.openSession(s)
            }}
          >
            {t(s === m.session ? 'room.main' : 'room.work')} · {labelFor(p.spaces, s)}
          </button>
        ))}
        {sessions
          .slice()
          .reverse()
          .map((s: ChannelSession) => (
            <button
              key={s.sessionId}
              onClick={() => {
                close()
                p.openSession(s)
              }}
            >
              {r.data.rooms.find((x) => x.id === s.roomId)?.name ?? t('channel.dm')} · {labelFor(p.spaces, s)} ·{' '}
              {r.data.messages.find((x) => x.id === s.threadId)?.text.slice(0, 48)}
            </button>
          ))}
        {error && <div role="alert">{error}</div>}
      </div>
    </DialogFrame>
  )
}
