import { createHash, randomUUID } from 'node:crypto'
import { OrcaRpcError, SendOutcomeUnknown, SendRefused } from '@pitter/orca-client'
import type {
  ChannelAccess,
  ChannelRef,
  CliTask,
  CliTaskRetry,
  CliTaskSend,
  CliTaskStart,
  CliTaskStarted,
  CliTaskStopped,
} from '@pitter/protocol'
import { closeChat, HALT_MS, stopChat } from './chat-halt.js'
import { allow, type CliCaller } from '../callers/cli-caller.js'
import { type CliLookup } from '../callers/cli-lookup.js'
import { LookupError } from '../shared/errors.js'
import { type At } from '../callers/cli-caller.js'
import { senderLine, type CliMessages } from '../callers/cli-messages.js'
import { settled } from '../shared/errors.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { isOver, isRunning, type TaskStore } from './task-store.js'
import { type SavedTask } from '../storage/records.js'
import { firstText, nextText } from './task-text.js'

/** Result of a stop. halted: the stop was sent and confirmed. idle: there was no turn to stop. settled: a result was decided before that. */
export type Halt = Pick<CliTaskStopped, 'outcome' | 'queued'>

/** What watches handed-out work (TaskWatch). */
export type TaskWatchPort = {
  /** Stops the chat that took the work and stores it as halted. cancel sends the stop. */
  halt(id: string, cancel: () => Promise<void>, timeoutMs: number): Promise<Halt>
  /** Looks again soon. */
  check(id: string): void
  view(t: SavedTask): CliTask
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
}

/** Number of tasks one chat can have handed out at the same time. */
const OPEN_MAX = 4

const taskId = (requestId: string) => `tk_${requestId}`
const noEffort = (at: At, model: string, effort: string, efforts: string[]) =>
  new LookupError(
    400,
    `${at.host}: ${model} does not accept effort ${effort}.${efforts.length ? ` Available: ${efforts.join(', ')}` : ''}`,
  )
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')

/** Choices for handing a task out again. If the agent changes, the previous model, effort, and permission do not apply. */
function picksAgain(old: SavedTask, q: CliTaskRetry, agent: string) {
  const same = agent === old.agent
  const model = q.model ?? (same ? old.model : undefined)
  const effort = q.effort ?? (same && model === old.model ? old.effort : undefined)
  return { model, effort, permissionMode: same ? old.permissionMode : undefined }
}

/** The pitter task command. A task is saved before orca is called, and repeated calls continue from the saved step. */
export class CliTasks {
  /** Changes each task one at a time, so requests that were cut off while waiting and called again do not overlap. */
  private readonly turns = new Map<string, Promise<unknown>>()
  private readonly way: Parameters<typeof stopChat>[0]

  constructor(
    private readonly hosts: HostsService,
    private readonly lookup: CliLookup,
    private readonly messages: CliMessages,
    private readonly deps: OrcaDeps,
    private readonly tasks: TaskStore,
    private readonly watch: TaskWatchPort,
    /** Checks a task a bot starts and decides the worker's permission. */
    private readonly bots?: (owner: SavedTask['owner'], to: ChannelRef, agent: string) => ChannelAccess | undefined,
  ) {
    this.way = { hosts, deps, messages }
  }

  async start(q: CliTaskStart, caller: CliCaller): Promise<CliTaskStarted> {
    return await this.inTurn(taskId(q.requestId), async (id) => {
      // The hash of a request without effort must equal the one from before this field existed.
      const input = hash([
        q.title,
        q.body,
        q.agent,
        q.model,
        q.host,
        q.worktreeId,
        q.fresh,
        ...(q.effort ? [q.effort] : []),
      ])
      const known = this.tasks.get(id)
      if (known && known.input !== input)
        throw new LookupError(400, 'Same request ID, but the content differs from the first time.')
      if (known) allow(caller, this.at(known))
      const t = known ?? (await this.plan(id, input, q, caller))
      return this.started(t.state === 'starting' ? await this.advance(t, known !== undefined) : t)
    })
  }

  /** Handed-out work, most recent first. Without all, only unfinished work handed out by the calling chat. */
  async list(q: { all: boolean; me?: string | undefined }, caller: CliCaller): Promise<CliTask[]> {
    const mine = q.all ? () => true : await this.ownedBy(q.me, caller)
    return this.tasks
      .all()
      .filter((t) => q.all || (!isOver(t.state) && mine(t)))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((t) => this.watch.view(t))
  }

  show(id: string): CliTask {
    return this.watch.view(this.get(id))
  }

  async wait(
    id: string,
    q: { me?: string | undefined; timeoutMs: number },
    caller: CliCaller,
    signal?: AbortSignal,
  ): Promise<{ task: CliTask; timedOut: boolean }> {
    await this.mine(id, q.me, caller)
    return await this.watch.wait(id, q.timeoutMs, signal)
  }

  /** Stops waiting for the result. The agent and worktree are left as they are. */
  async drop(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTask> {
    await this.mine(id, q.me, caller)
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
      return this.watch.view(this.tasks.update(id, { state: 'dropped', news }))
    })
  }

  /** Stops the current turn. The chat and worktree are left as they are. */
  async stop(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTaskStopped> {
    allow(caller, this.at(await this.mine(id, q.me, caller)))
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      if (t.state === 'starting')
        throw new LookupError(
          400,
          `This work has not started yet. Continue it with task start --retry ${t.round.requestId}, or clear it with pitter task drop.`,
        )
      if (t.state !== 'working') return { task: this.watch.view(t), outcome: 'idle', queued: false }
      const to = this.at(t)
      const halt = await this.watch.halt(id, () => stopChat(this.way, to, t.sessionId), HALT_MS)
      return { task: this.watch.view(this.get(id)), ...halt }
    })
  }

  /** Closes the chat that took the work. The worktree and orca's conversation history are left as they are. */
  async close(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTask> {
    allow(caller, this.at(await this.mine(id, q.me, caller)))
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      if (isRunning(t.state))
        throw new LookupError(400, `It is still working. Stop it first with pitter task stop ${id}.`)
      if (t.chatClosed) return this.watch.view(t)
      await closeChat(this.way, this.at(t), t.sessionId)
      return this.watch.view(this.tasks.update(id, { chatClosed: true }))
    })
  }

  /** Hands it out again to a new chat in the same worktree. The earlier task ends after the new one starts. */
  async retry(id: string, q: CliTaskRetry, caller: CliCaller): Promise<CliTaskStarted> {
    return await this.inTurn(taskId(q.requestId), async (nextId) => {
      const input = hash(['retry', id, q.body, q.agent, q.model, q.effort])
      const known = this.tasks.get(nextId)
      if (known && known.input !== input)
        throw new LookupError(400, 'Same request ID, but the content differs from the first time.')
      if (known) allow(caller, this.at(known))
      const t = known ?? (await this.planAgain(nextId, input, id, q, caller))
      const next = t.state === 'starting' ? await this.advance(t, known !== undefined) : t
      const old = this.tasks.get(id)
      if (old && old.state !== 'retried') {
        const news = old.news?.how === 'held' ? { ...old.news, how: 'taken' as const } : old.news
        this.tasks.update(id, { state: 'retried', retriedBy: nextId, news })
      }
      return this.started(next)
    })
  }

  private async planAgain(
    id: string,
    input: string,
    oldId: string,
    q: CliTaskRetry,
    caller: CliCaller,
  ): Promise<SavedTask> {
    const old = await this.mine(oldId, q.from.me, caller)
    const to = this.at(old)
    allow(caller, to)
    if (old.state === 'retried')
      throw new LookupError(400, `This work was already handed out again. New task: ${old.retriedBy ?? '(unknown)'}`)
    if (isRunning(old.state) || old.worktreeId === null)
      throw new LookupError(400, `It is still working. Stop it first with pitter task stop ${oldId}.`)
    const body = q.body ?? old.body
    if (body === undefined)
      throw new LookupError(400, 'The body first handed out is no longer stored. Give a body with --body-file.')
    const agent = q.agent ?? old.agent
    const { model, effort, permissionMode } = picksAgain(old, q, agent)
    if (effort && !model) throw new LookupError(400, 'Give the effort together with a model.')
    const from = await this.messages.sender(q.from, caller)
    await this.knows(to, agent)
    if (effort) await this.offers(to, old.worktreeId, agent, model!, effort)
    const owner = { hostId: caller.hostId, sessionId: from.sessionId ?? null, chat: from.chat === true }
    // The earlier task ends soon, so do not count it.
    this.admit(owner, from.sessionId ?? q.from.me, oldId)
    const at = Date.now()
    const t: SavedTask = {
      id,
      title: old.title,
      agent,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      body,
      retryOf: oldId,
      state: 'starting',
      owner,
      hostId: old.hostId,
      worktreeId: old.worktreeId,
      sessionId: `krill-${q.requestId}`,
      round: {
        requestId: q.requestId,
        text: firstText({ sender: senderLine(from), id, title: old.title, body, again: true }),
        sent: false,
      },
      input,
      told: null,
      news: null,
      createdAt: at,
      updatedAt: at,
    }
    this.tasks.save(t)
    return t
  }

  /** Answers a question or hands out more. Finished work goes back to working. */
  async send(id: string, q: CliTaskSend, caller: CliCaller): Promise<CliTask> {
    allow(caller, this.at(await this.mine(id, q.from.me, caller)))
    return await this.inTurn(id, async () => {
      const was = this.get(id)
      const digest = hash(q.body)
      const again = was.round.requestId === q.requestId
      if (again && was.round.digest !== digest)
        throw new LookupError(400, 'Same request ID, but the body differs from the first time. This text was not sent.')
      if (again && was.round.sent) return this.watch.view(was)
      if (was.state === 'starting') throw new LookupError(400, 'This work has not started yet. Call task start again.')
      const text = again ? was.round.text : await this.nextRound(was, q, caller)
      const t = this.get(id)
      if (!again) {
        if (isOver(t.state))
          this.limit(
            t.owner,
            this.tasks.all().filter((x) => !isOver(x.state)),
          )
        // A follow-up means the previous news is already known.
        const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
        // If the user reopened a chat that was closed, clear the closed record.
        this.tasks.update(id, {
          state: 'working',
          round: { requestId: q.requestId, text, sent: false, digest },
          news,
          chatClosed: false,
        })
      }
      try {
        await this.post(id)
      } catch (e) {
        const sure = e instanceof LookupError && e.status !== 504
        if (sure && !again)
          this.tasks.update(id, { state: t.state, round: t.round, news: t.news, chatClosed: t.chatClosed ?? false })
        throw e
      }
      const sent = this.tasks.update(id, { round: { ...this.get(id).round, sent: true } })
      this.watch.check(id)
      return this.watch.view(sent)
    })
  }

  /** Sends the saved text. orca repeats the same refusal for a refused request ID, so the next send uses a new ID. */
  private async post(id: string): Promise<void> {
    const t = this.get(id)
    const { requestId, sendId, text } = t.round
    try {
      await this.messages.post(this.at(t), { id: t.sessionId, text, requestId: sendId ?? requestId })
    } catch (e) {
      if (e instanceof LookupError && e.cause instanceof SendRefused)
        this.tasks.update(id, { round: { ...t.round, sendId: randomUUID() } })
      throw e
    }
  }

  private async nextRound(t: SavedTask, q: CliTaskSend, caller: CliCaller): Promise<string> {
    // A chat that dropped out of the list when stopped reopens when it gets text (conformance test). A closed chat is not reopened.
    const open =
      t.state === 'halted' && !t.chatClosed
        ? undefined
        : this.lookup.session(t.sessionId, t.hostId).catch((e: unknown) => {
            if (e instanceof LookupError && e.status === 404)
              throw new LookupError(
                404,
                `The chat that took the work is closed. Reopen it, or hand it out again to a new chat with pitter task retry ${t.id}.`,
              )
            throw e
          })
    const [from] = await Promise.all([this.messages.sender(q.from, caller), open])
    return nextText({ sender: senderLine(from), id: t.id, title: t.title, body: q.body })
  }

  private get(id: string): SavedTask {
    const t = this.tasks.get(id)
    if (!t) throw new LookupError(404, `No such task: ${id}`)
    return t
  }

  private async mine(id: string, me: string | undefined, caller: CliCaller): Promise<SavedTask> {
    const t = this.get(id)
    if (!(await this.ownedBy(me, caller))(t))
      throw new LookupError(403, 'Only the chat that handed out this work can use it.')
    return t
  }

  /** Whether the calling chat handed out this work. If the session ID is unknown, only checks for the same device. This prevents mistakes; it is not proof of identity. */
  private async ownedBy(me: string | undefined, caller: CliCaller): Promise<(t: SavedTask) => boolean> {
    const found =
      me && caller.hostId
        ? await this.lookup.sessions({ host: caller.hostId, me }, caller).catch(() => undefined)
        : undefined
    const self = found?.self
    return ({ owner }) =>
      owner.hostId === caller.hostId && (!self || owner.sessionId === null || owner.sessionId === self)
  }

  /** Decides where to hand it out and saves that. Nothing is created yet. */
  private async plan(id: string, input: string, q: CliTaskStart, caller: CliCaller): Promise<SavedTask> {
    const given = q.worktreeId ?? q.fresh?.from
    const [from, place] = await Promise.all([
      this.messages.sender(q.from, caller),
      given ? this.lookup.worktree(given, q.host) : this.lookup.current(q.from.here, caller),
    ])
    allow(caller, place)
    await this.knows(place, q.agent)
    if (q.effort) await this.offers(place, place.id, q.agent, q.model!, q.effort)
    const fresh = q.fresh && (await this.branchOff(place.hostId, place.id, q.fresh))
    const owner = { hostId: caller.hostId, sessionId: from.sessionId ?? null, chat: from.chat === true }
    const permissionMode = this.bots?.(owner, { hostId: place.hostId, worktreeId: place.id }, q.agent)
    // Nothing waits from here to the save, so simultaneous requests cannot exceed the limit together.
    this.admit(owner, from.sessionId ?? q.from.me)
    const at = Date.now()
    const t: SavedTask = {
      id,
      title: q.title,
      agent: q.agent,
      ...(q.model ? { model: q.model } : {}),
      ...(q.effort ? { effort: q.effort } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      body: q.body,
      state: 'starting',
      owner,
      hostId: place.hostId,
      worktreeId: fresh ? null : place.id,
      sessionId: `krill-${q.requestId}`,
      ...(fresh ? { fresh } : {}),
      round: {
        requestId: q.requestId,
        text: firstText({ sender: senderLine(from), id, title: q.title, body: q.body }),
        sent: false,
      },
      input,
      told: null,
      news: null,
      createdAt: at,
      updatedAt: at,
    }
    this.tasks.save(t)
    return t
  }

  /** Whether the device has that agent. Finding out after creating the worktree would leave an empty worktree behind. */
  private async knows(at: At, agent: string): Promise<void> {
    const all = await this.deps.listAgents(this.hosts.connection(at.hostId)).catch((e: unknown) => {
      throw this.messages.failed(at, e, 'Could not read the agent list')
    })
    if (!all.includes(agent))
      throw new LookupError(400, `${at.host} has no such agent: ${agent}. Available: ${all.join(', ')}`)
  }

  /** The repository and branch the new worktree forks from, and the number of changes that will be left out. */
  private async branchOff(
    hostId: string,
    worktreeId: string,
    q: { name: string; base?: string | undefined },
  ): Promise<NonNullable<SavedTask['fresh']>> {
    const { worktrees } = await this.hosts.worktrees(hostId)
    const from = worktrees.find((w) => w.id === worktreeId)
    if (!from) throw new LookupError(404, `No such worktree: ${worktreeId}`)
    const baseBranch = q.base ?? from.branch
    if (!baseBranch) throw new LookupError(400, 'This worktree has no branch. Set the base with --base.')
    const left = await this.deps.git.status(this.hosts.connection(hostId), worktreeId).then(
      (s) => new Set(s.changes.map((c) => c.path)).size,
      () => null,
    )
    return { repoId: from.repoId, name: q.name, baseBranch, left, setupSkipped: false, baseChanged: false }
  }

  /** If the list from before the new chat has the model, check the effort first. The list sometimes comes back empty, so check again after creating the chat. */
  private async offers(at: At, worktreeId: string, agent: string, model: string, effort: string): Promise<void> {
    const models = await this.deps
      .agentModelCatalog(this.hosts.connection(at.hostId), agent, worktreeId)
      .catch(() => [])
    const efforts = models.find((m) => m.id === model)?.efforts.map((e) => e.value) ?? []
    if (efforts.length && !efforts.includes(effort)) throw noEffort(at, model, effort, efforts)
  }

  /** Whether the created chat started with that effort. orca accepts unknown values without an error. If not, closes the chat and fails. */
  private async checkEffort(to: At, t: SavedTask): Promise<void> {
    if (!t.effort || !t.model) return
    const conn = this.hosts.connection(to.hostId)
    try {
      const o = await this.deps.agentOptions(conn, t.sessionId).catch((e: unknown) => {
        throw this.messages.failed(to, e, 'Could not check the effort')
      })
      const efforts = o.models.find((m) => m.id === t.model)?.efforts.map((e) => e.value) ?? []
      if (o.current.effort !== t.effort || (efforts.length && !efforts.includes(t.effort)))
        throw noEffort(to, t.model, t.effort, efforts)
    } catch (e) {
      await this.deps.closeAgentSession(conn, t.sessionId).catch(() => undefined)
      throw e
    }
  }

  private admit(owner: SavedTask['owner'], me: string | undefined, except?: string): void {
    const open = this.tasks.all().filter((t) => !isOver(t.state) && t.id !== except)
    if (me && open.some((t) => t.hostId === owner.hostId && t.sessionId === me))
      throw new LookupError(403, 'You cannot hand work to another agent while doing work that was handed to you.')
    this.limit(owner, open)
  }

  private limit(owner: SavedTask['owner'], open: SavedTask[]): void {
    const mine = open.filter((t) => t.owner.hostId === owner.hostId && t.owner.sessionId === owner.sessionId)
    if (mine.length >= OPEN_MAX)
      throw new LookupError(
        403,
        'Up to four tasks can be handed out at the same time. Check on finished ones, or clear them with pitter task drop.',
      )
  }

  /** Creates the worktree, the chat and the first text in that order. Saves after each step. */
  private async advance(saved: SavedTask, again: boolean): Promise<SavedTask> {
    let t = saved
    const to = this.at(t)
    if (t.fresh && t.worktreeId === null) t = await this.makeWorktree(to, t, t.fresh, again)
    const resume = (e: unknown, what: string): unknown => {
      if (!(e instanceof LookupError)) return e
      // For errors with an unknown result, the command adds the same guidance.
      const how = e.status === 504 ? '' : ` To continue, add --retry ${t.round.requestId} to the same command.`
      return new LookupError(e.status, `${what}. ${e.message}${how}`)
    }
    const { sessionId, agent, model, effort } = t
    const worktreeId = t.worktreeId!
    try {
      const made = await this.messages.openChat(to, {
        sessionId,
        worktreeId,
        agent,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(t.permissionMode ? { permissionMode: t.permissionMode } : {}),
      })
      // A chat that already existed was checked by the earlier request or has been sent text.
      if (made) await this.checkEffort(to, t)
    } catch (e) {
      if (t.fresh) {
        const err = resume(e, `The worktree was created (${worktreeId})`)
        if (!(err instanceof LookupError) || err.status === 504) throw err
        throw new LookupError(
          err.status,
          `${err.message} If it keeps failing, clear it with pitter task drop ${t.id} and hand it out anew with --worktree "${worktreeId}".`,
        )
      }
      if (e instanceof LookupError && e.status !== 504 && !again) this.tasks.remove(t.id)
      throw e
    }
    try {
      await this.post(t.id)
    } catch (e) {
      throw resume(e, `The chat was created (session ${sessionId})`)
    }
    t = this.tasks.update(t.id, { state: 'working', round: { ...t.round, sent: true } })
    this.watch.check(t.id)
    return t
  }

  private async makeWorktree(
    to: At,
    t: SavedTask,
    fresh: NonNullable<SavedTask['fresh']>,
    replay: boolean,
  ): Promise<SavedTask> {
    const { repoId, name, baseBranch } = fresh
    try {
      const w = await this.deps.createWorktree(this.hosts.connection(to.hostId), {
        repoId,
        name,
        baseBranch,
        requestId: t.round.requestId,
        replay,
      })
      const { setupSkipped, baseChanged } = w
      return this.tasks.update(t.id, { worktreeId: w.id, fresh: { ...fresh, setupSkipped, baseChanged } })
    } catch (e) {
      const err = settled('worktree.create', e)
      if (replay && err instanceof OrcaRpcError && err.code === 'retry_not_replayable') {
        const hint = await this.sameName(to.hostId, repoId, name)
        this.tasks.remove(t.id)
        throw new LookupError(
          404,
          `It is unknown whether the worktree was created, and orca has no record of it. ${hint}`,
        )
      }
      // Delete only when orca answered that it could not create it, or it was never sent.
      if (err instanceof OrcaRpcError || (!replay && !(err instanceof SendOutcomeUnknown))) this.tasks.remove(t.id)
      throw this.messages.failed(to, err, 'Could not create the worktree')
    }
  }

  private async sameName(hostId: string, repoId: string, name: string): Promise<string> {
    const list = await this.hosts.worktrees(hostId).catch(() => undefined)
    if (!list)
      return 'Check with pitter worktree list whether a worktree with the same name exists, then hand it out again.'
    const found = list.worktrees.find(
      (w) => w.repoId === repoId && (w.branch === name || w.path.split(/[\\/]/).at(-1) === name),
    )
    return found
      ? `A worktree with the same name exists. Check it, then hand out the work with --worktree "${found.id}".`
      : 'There is no worktree with the same name. Hand it out as a new request without --retry.'
  }

  private started(t: SavedTask): CliTaskStarted {
    return {
      task: this.watch.view(t),
      tell: t.owner.chat && t.owner.sessionId ? 'chat' : 'wait',
      left: t.fresh ? t.fresh.left : 0,
      setupSkipped: t.fresh?.setupSkipped ?? false,
      baseChanged: t.fresh?.baseChanged ?? false,
    }
  }

  private at(t: SavedTask): At {
    return { hostId: t.hostId, host: this.hosts.summaries().find((h) => h.id === t.hostId)?.name ?? t.hostId }
  }

  private async inTurn<T>(id: string, work: (id: string) => Promise<T>): Promise<T> {
    const turn = (this.turns.get(id) ?? Promise.resolve()).catch(() => {}).then(() => work(id))
    this.turns.set(id, turn)
    try {
      return await turn
    } finally {
      if (this.turns.get(id) === turn) this.turns.delete(id)
    }
  }
}
