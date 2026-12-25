import { randomUUID } from 'node:crypto'
import type { AgentLoad } from '@pitter/orca-client'
import {
  sessionMarkLine,
  type AssistantBinding,
  type CliSender,
  type CliSessionClose,
  type CliSessionHalt,
  type CliSessionMark,
  type CliSessionStop,
} from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { LookupError } from '../shared/errors.js'
import type { SavedSessionMark } from '../storage/records.js'
import type { Store } from '../storage/store.js'
import { isOver, type TaskStore } from './task-store.js'
import { closeChat, HALT_MS, stopChat, type ChatHalt } from './chat-halt.js'
import { allow, type At, type CliCaller } from '../callers/cli-caller.js'
import { only, type CliLookup } from '../callers/cli-lookup.js'
import { senderName, type CliMessages } from '../callers/cli-messages.js'

/** 닫기를 보낸 뒤 닫힌 것을 확인하는 시간. */
const CLOSE_MS = 5_000
/** 멈춘 뒤 orca가 백그라운드 작업 목록을 비울 때까지 기다리는 시간. 정지보다 조금 늦게 비운다(실제 확인). */
const SETTLE_MS = 3_000
/** 남기는 기록의 수. */
const MARKS_MAX = 500

type Target = At & { sessionId: string; title: string | null; worktreeId: string | null }
type Left = Pick<CliSessionHalt, 'queued' | 'background'>
type Halted = Left & Pick<CliSessionHalt, 'outcome' | 'waited' | 'ended'>

/** pitter session stop·close. 사용자가 연 채팅도 대상이다. 한 번에 하나만 받고, 터미널과 프로세스는 건드리지 않는다. */
export class CliSessions {
  constructor(
    private readonly opts: {
      hosts: HostsService
      lookup: CliLookup
      messages: CliMessages
      deps: OrcaDeps
      halts: ChatHalt
      store: Pick<Store, 'sessionMarks' | 'transaction'>
      tasks: TaskStore
      /** 비서의 메인 대화. */
      assistant: () => AssistantBinding | undefined
    },
  ) {}

  /** 지금 차례만 멈춘다. 채팅은 남는다. */
  async stop(id: string, q: CliSessionStop, caller: CliCaller): Promise<CliSessionHalt> {
    const { to, by } = await this.admit(id, q, caller, 'stop')
    return this.result(to, await this.halt(to, by, await this.left(to)))
  }

  /** 채팅을 닫는다. 대화 기록, 워크트리, 브랜치는 남는다. */
  async close(id: string, q: CliSessionClose, caller: CliCaller): Promise<CliSessionHalt> {
    const found = await this.admit(id, q, caller, 'close').catch(async (e: unknown) => {
      const closed = e instanceof LookupError && e.status === 404 ? await this.closedAt(id, q.host) : undefined
      if (!closed) throw e
      allow(caller, closed)
      return { to: { ...closed, sessionId: id, title: null, worktreeId: null }, by: undefined }
    })
    const { to, by } = found
    if (by === undefined)
      return this.result(to, { outcome: 'already', waited: false, queued: null, background: null, ended: null })
    const look = await this.opts.halts.look(to)
    if (look === 'unknown') throw new LookupError(502, '기기에 물어보지 못해 닫지 않았다.')
    const status = look === 'missing' ? 'idle' : look.status
    let left: Left & Pick<CliSessionHalt, 'ended'> = { ...(await this.left(to)), ended: 0 }
    if (!q.stop) {
      const why =
        status === 'attention'
          ? '사람의 답(승인이나 질문)을 기다리는 채팅이다'
          : status === 'working'
            ? '아직 일하는 중이다'
            : left.background
              ? `백그라운드 작업 ${left.background}개가 돈다`
              : undefined
      if (why) throw new LookupError(400, `${why}. 닫지 않았다. 사용자가 멈추고 닫으라고 했으면 --stop 을 붙인다.`)
    }
    const waited = status === 'attention'
    if (status !== 'idle') {
      const { outcome, waited, ...after } = await this.halt(to, by, left)
      if (outcome === 'unstopped') return this.result(to, { outcome, waited, ...after })
      left = after
    }
    const done = await this.marked(to, 'close', by, async () => {
      await closeChat(this.opts, to, to.sessionId)
      return await this.opts.halts.untilClosed(to, CLOSE_MS).catch(() => false)
    })
    // 맡긴 일의 채팅이면 task send가 닫은 채팅을 다시 열지 않게 한다.
    if (done) for (const t of this.tasksOf(to)) this.opts.tasks.update(t.id, { chatClosed: true })
    return this.result(to, { outcome: done ? 'closed' : 'unclosed', waited, ...left })
  }

  /** 그 채팅을 멈추거나 닫은 기록. 오래된 것부터. */
  marks(id: string): CliSessionMark[] {
    return this.opts.store.sessionMarks
      .list()
      .filter((m) => m.sessionId === id)
      .map(({ act, done, by, at }) => ({ act, done, by, at }))
  }

  /** 목록에 없는 채팅의 오류에 마지막 기록을 덧붙인다. 닫힌 채팅을 누가 닫았는지 여기서 안다. */
  explain(id: string, e: unknown): unknown {
    const last = this.marks(id).at(-1)
    if (!(e instanceof LookupError) || e.status !== 404 || !last) return e
    return new LookupError(404, `${e.message}. 마지막 기록: ${sessionMarkLine(last)}`)
  }

  /** 대상을 찾고, 해서는 안 되는 것을 모두 거절한다. orca에는 아직 아무것도 보내지 않는다. */
  private async admit(
    id: string,
    q: { host?: string | undefined; from: CliSender },
    caller: CliCaller,
    act: CliSessionMark['act'],
  ): Promise<{ to: Target; by: string }> {
    const { lookup, messages, assistant } = this.opts
    const what = act === 'stop' ? '멈출' : '닫을'
    const self = () => new LookupError(400, `자기 자신은 ${what} 수 없다.`)
    if (id === q.from.me) throw self()
    const [found, from] = await Promise.all([lookup.session(id, q.host), messages.sender(q.from, caller)])
    const s = only(found.sessions, '세션')
    const to: Target = { hostId: s.hostId, host: s.host, sessionId: id, title: s.title, worktreeId: s.worktreeId }
    allow(caller, to)
    if (found.sessions.some((x) => x.kind === 'terminal'))
      throw new LookupError(
        400,
        `터미널에서 도는 에이전트는 ${what} 수 없다. 프로세스를 끝내야 하는데 Pitter는 끝내지 않는다. 사용자에게 알린다.`,
      )
    if (await messages.isSelf(to, id, q.from, from)) throw self()
    const main = assistant()
    if (main?.hostId === to.hostId && (main.sessionId === id || (await messages.rootOn(to, main.sessionId)) === id))
      throw new LookupError(400, `비서의 메인 대화는 ${what} 수 없다.`)
    const own = this.tasksOf(to).find(
      (t) =>
        !isOver(t.state) &&
        t.owner.sessionId !== null &&
        t.owner.sessionId === from.sessionId &&
        t.owner.hostId === caller.hostId,
    )
    // task 명령으로 해야 실패 소식이 오지 않고 작업의 상태가 맞는다.
    if (own) throw new LookupError(400, `자신이 맡긴 일의 채팅이다. pitter task ${act} ${own.id} 로 한다.`)
    return { to, by: senderName({ ...from, sessionId: from.sessionId ?? q.from.me ?? '' }) }
  }

  private async halt(to: Target, by: string, before: Left): Promise<Halted> {
    const { halts } = this.opts
    const look = await halts.look(to)
    if (look === 'unknown') throw new LookupError(502, '기기에 물어보지 못해 멈추지 않았다.')
    if (look === 'missing' || look.status === 'idle') return { outcome: 'idle', waited: false, ...before, ended: 0 }
    const done = await this.marked(to, 'stop', by, async () => {
      await stopChat(this.opts, to, to.sessionId)
      return (await halts.untilRest(to, HALT_MS).catch(() => undefined)) !== undefined
    })
    let after = await this.left(to)
    if (done && after.background)
      await halts.until(SETTLE_MS, async () => {
        after = await this.left(to)
        return after.background ? undefined : true
      })
    // Claude는 차례를 멈추면 백그라운드 작업도 끝낸다(실제 확인).
    const known = before.background !== null && after.background !== null
    const ended = known ? Math.max(0, before.background! - after.background!) : null
    return { outcome: done ? 'stopped' : 'unstopped', waited: look.status === 'attention', ...after, ended }
  }

  /** 보내기 전에 기록하고, 확인하면 고친다. 보내지 못한 것이 확실하면 지운다. */
  private async marked(to: Target, act: CliSessionMark['act'], by: string, work: () => Promise<boolean>) {
    const { store } = this.opts
    const { hostId, sessionId } = to
    const m: SavedSessionMark = { id: randomUUID(), hostId, sessionId, act, done: false, by, at: Date.now() }
    store.transaction(() => {
      store.sessionMarks.save(m.id, m, m.at)
      for (const old of store.sessionMarks.list().slice(0, -MARKS_MAX)) store.sessionMarks.delete(old.id)
    })
    try {
      const done = await work()
      if (done) store.sessionMarks.save(m.id, { ...m, done }, m.at)
      return done
    } catch (e) {
      if (!(e instanceof LookupError && e.status === 504)) store.sessionMarks.delete(m.id)
      throw e
    }
  }

  /** 남은 글과 백그라운드 작업. 읽지 못하면 모른다고 한다. 이 때문에 멈추지 못하면 안 된다. */
  private async left(to: Target): Promise<Left> {
    const { hosts, deps } = this.opts
    const load: Partial<AgentLoad> = await deps.agentLoad(hosts.connection(to.hostId), to.sessionId).catch(() => ({}))
    return { queued: load.queued ?? null, background: load.background ?? null }
  }

  /** orca가 알지만 열린 곳이 없는 채팅의 기기. */
  private async closedAt(id: string, host: string | undefined): Promise<At | undefined> {
    const { hosts, lookup, deps } = this.opts
    const asks = lookup
      .pick(host)
      .filter((h) => h.state === 'connected')
      .map(async (h) => {
        const conn = hosts.connection(h.id)
        // 모르는 채팅이면 여기서 실패한다.
        await deps.agentRoot(conn, id)
        if ((await deps.agentPlaces(conn, id)) !== 0) throw new Error('아직 열려 있다')
        return { hostId: h.id, host: h.name }
      })
    return await Promise.any(asks).catch(() => undefined)
  }

  private tasksOf(to: Target) {
    return this.opts.tasks.all().filter((t) => t.hostId === to.hostId && t.sessionId === to.sessionId)
  }

  private result(to: Target, r: Halted): CliSessionHalt {
    const { hostId, host, sessionId, title, worktreeId } = to
    return { hostId, host, sessionId, title, worktreeId, ...r }
  }
}
