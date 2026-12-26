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

/** How long to check that it closed after sending the close. */
const CLOSE_MS = 5_000
/** How long to wait after a stop for orca to empty the background work list. It empties a little later than the stop (checked for real). */
const SETTLE_MS = 3_000
/** Number of records kept. */
const MARKS_MAX = 500

type Target = At & { sessionId: string; title: string | null; worktreeId: string | null }
type Left = Pick<CliSessionHalt, 'queued' | 'background'>
type Halted = Left & Pick<CliSessionHalt, 'outcome' | 'waited' | 'ended'>

/** pitter session stop and close. Chats opened by the user count too. Takes one at a time and does not touch terminals or processes. */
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
      /** The assistant's main conversation. */
      assistant: () => AssistantBinding | undefined
    },
  ) {}

  /** Stops only the current turn. The chat stays. */
  async stop(id: string, q: CliSessionStop, caller: CliCaller): Promise<CliSessionHalt> {
    const { to, by } = await this.admit(id, q, caller, 'stop')
    return this.result(to, await this.halt(to, by, await this.left(to)))
  }

  /** Closes the chat. The conversation history, worktree and branch stay. */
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
    if (look === 'unknown') throw new LookupError(502, 'Not closed, because the device could not be asked.')
    const status = look === 'missing' ? 'idle' : look.status
    let left: Left & Pick<CliSessionHalt, 'ended'> = { ...(await this.left(to)), ended: 0 }
    if (!q.stop) {
      const why =
        status === 'attention'
          ? 'The chat is waiting for a person to answer (an approval or a question)'
          : status === 'working'
            ? 'It is still working'
            : left.background
              ? `Background tasks are running: ${left.background}`
              : undefined
      if (why)
        throw new LookupError(400, `${why}. It was not closed. If the user said to stop and close it, add --stop.`)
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
    // If the chat belongs to handed-out work, keep task send from reopening the closed chat.
    if (done) for (const t of this.tasksOf(to)) this.opts.tasks.update(t.id, { chatClosed: true })
    return this.result(to, { outcome: done ? 'closed' : 'unclosed', waited, ...left })
  }

  /** Records of stopping or closing that chat, oldest first. */
  marks(id: string): CliSessionMark[] {
    return this.opts.store.sessionMarks
      .list()
      .filter((m) => m.sessionId === id)
      .map(({ act, done, by, at }) => ({ act, done, by, at }))
  }

  /** Adds the last record to the error for a chat that is not in the list. This shows who closed a closed chat. */
  explain(id: string, e: unknown): unknown {
    const last = this.marks(id).at(-1)
    if (!(e instanceof LookupError) || e.status !== 404 || !last) return e
    return new LookupError(404, `${e.message}. Last record: ${sessionMarkLine(last)}`)
  }

  /** Finds the target and refuses everything that must not be done. Nothing has been sent to orca yet. */
  private async admit(
    id: string,
    q: { host?: string | undefined; from: CliSender },
    caller: CliCaller,
    act: CliSessionMark['act'],
  ): Promise<{ to: Target; by: string }> {
    const { lookup, messages, assistant } = this.opts
    const what = act === 'stop' ? 'stop' : 'close'
    const self = () => new LookupError(400, `You cannot ${what} yourself.`)
    if (id === q.from.me) throw self()
    const [found, from] = await Promise.all([lookup.session(id, q.host), messages.sender(q.from, caller)])
    const s = only(found.sessions, 'session')
    const to: Target = { hostId: s.hostId, host: s.host, sessionId: id, title: s.title, worktreeId: s.worktreeId }
    allow(caller, to)
    if (found.sessions.some((x) => x.kind === 'terminal'))
      throw new LookupError(
        400,
        `You cannot ${what} an agent running in a terminal. That needs its process to end, and Pitter does not end it. Tell the user.`,
      )
    if (await messages.isSelf(to, id, q.from, from)) throw self()
    const main = assistant()
    if (main?.hostId === to.hostId && (main.sessionId === id || (await messages.rootOn(to, main.sessionId)) === id))
      throw new LookupError(400, `You cannot ${what} the assistant's main conversation.`)
    const own = this.tasksOf(to).find(
      (t) =>
        !isOver(t.state) &&
        t.owner.sessionId !== null &&
        t.owner.sessionId === from.sessionId &&
        t.owner.hostId === caller.hostId,
    )
    // It must go through the task command so that no failure news arrives and the task state is right.
    if (own) throw new LookupError(400, `This is the chat of work you handed out. Use pitter task ${act} ${own.id}.`)
    return { to, by: senderName({ ...from, sessionId: from.sessionId ?? q.from.me ?? '' }) }
  }

  private async halt(to: Target, by: string, before: Left): Promise<Halted> {
    const { halts } = this.opts
    const look = await halts.look(to)
    if (look === 'unknown') throw new LookupError(502, 'Not stopped, because the device could not be asked.')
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
    // When a turn is stopped, Claude ends its background work too (checked for real).
    const known = before.background !== null && after.background !== null
    const ended = known ? Math.max(0, before.background! - after.background!) : null
    return { outcome: done ? 'stopped' : 'unstopped', waited: look.status === 'attention', ...after, ended }
  }

  /** Records before sending and corrects it once confirmed. Deletes it if it was certainly not sent. */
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

  /** Text and background work left over. Unknown if it cannot be read. This must not prevent the stop. */
  private async left(to: Target): Promise<Left> {
    const { hosts, deps } = this.opts
    const load: Partial<AgentLoad> = await deps.agentLoad(hosts.connection(to.hostId), to.sessionId).catch(() => ({}))
    return { queued: load.queued ?? null, background: load.background ?? null }
  }

  /** The device of a chat that orca knows but that is not open anywhere. */
  private async closedAt(id: string, host: string | undefined): Promise<At | undefined> {
    const { hosts, lookup, deps } = this.opts
    const asks = lookup
      .pick(host)
      .filter((h) => h.state === 'connected')
      .map(async (h) => {
        const conn = hosts.connection(h.id)
        // An unknown chat fails here.
        await deps.agentRoot(conn, id)
        if ((await deps.agentPlaces(conn, id)) !== 0) throw new Error('still open')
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
