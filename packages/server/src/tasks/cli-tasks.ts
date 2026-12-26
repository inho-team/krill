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

/** 멈춘 결과. halted: 정지를 보내고 확인했다. idle: 멈출 차례가 없었다. settled: 그 전에 결과가 정해졌다. */
export type Halt = Pick<CliTaskStopped, 'outcome' | 'queued'>

/** 맡긴 일을 살피는 쪽(TaskWatch). */
export type TaskWatchPort = {
  /** 맡은 채팅을 멈추고 멈춤으로 저장한다. cancel은 정지를 보낸다. */
  halt(id: string, cancel: () => Promise<void>, timeoutMs: number): Promise<Halt>
  /** 곧 다시 살핀다. */
  check(id: string): void
  view(t: SavedTask): CliTask
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
}

/** 한 채팅이 동시에 맡기는 일의 수. */
const OPEN_MAX = 4

const taskId = (requestId: string) => `tk_${requestId}`
const noEffort = (at: At, model: string, effort: string, efforts: string[]) =>
  new LookupError(
    400,
    `${at.host}의 ${model}은 강도 ${effort}를 받지 않는다.${efforts.length ? ` 쓸 수 있는 것: ${efforts.join(', ')}` : ''}`,
  )
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')

/** Choices for handing a task out again. If the agent changes, the previous model, effort, and permission do not apply. */
function picksAgain(old: SavedTask, q: CliTaskRetry, agent: string) {
  const same = agent === old.agent
  const model = q.model ?? (same ? old.model : undefined)
  const effort = q.effort ?? (same && model === old.model ? old.effort : undefined)
  return { model, effort, permissionMode: same ? old.permissionMode : undefined }
}

/** pitter task 명령. 작업은 orca를 부르기 전에 저장하고, 다시 부르면 저장한 단계부터 잇는다. */
export class CliTasks {
  /** 작업마다 한 번에 하나씩 바꾼다. 응답을 기다리다 끊고 다시 부른 요청이 겹치지 않게 한다. */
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
      // 강도가 없는 요청의 해시는 이 칸이 생기기 전과 같아야 한다.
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
      if (known && known.input !== input) throw new LookupError(400, '같은 요청 ID인데 내용이 처음과 다르다.')
      if (known) allow(caller, this.at(known))
      const t = known ?? (await this.plan(id, input, q, caller))
      return this.started(t.state === 'starting' ? await this.advance(t, known !== undefined) : t)
    })
  }

  /** 맡긴 일. 최근 것부터. all이 아니면 부른 채팅이 맡긴 끝나지 않은 일만. */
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

  /** 더는 결과를 기다리지 않는다. 에이전트와 워크트리는 그대로 둔다. */
  async drop(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTask> {
    await this.mine(id, q.me, caller)
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
      return this.watch.view(this.tasks.update(id, { state: 'dropped', news }))
    })
  }

  /** 지금 차례를 멈춘다. 채팅과 워크트리는 그대로 둔다. */
  async stop(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTaskStopped> {
    allow(caller, this.at(await this.mine(id, q.me, caller)))
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      if (t.state === 'starting')
        throw new LookupError(
          400,
          `아직 시작하지 못한 일이다. task start 를 --retry ${t.round.requestId} 로 잇거나 pitter task drop 으로 정리한다.`,
        )
      if (t.state !== 'working') return { task: this.watch.view(t), outcome: 'idle', queued: false }
      const to = this.at(t)
      const halt = await this.watch.halt(id, () => stopChat(this.way, to, t.sessionId), HALT_MS)
      return { task: this.watch.view(this.get(id)), ...halt }
    })
  }

  /** 맡은 채팅을 닫는다. 워크트리와 orca의 대화 기록은 그대로 둔다. */
  async close(id: string, q: { me?: string | undefined }, caller: CliCaller): Promise<CliTask> {
    allow(caller, this.at(await this.mine(id, q.me, caller)))
    return await this.inTurn(id, async () => {
      const t = this.get(id)
      if (isRunning(t.state)) throw new LookupError(400, `아직 일하는 중이다. pitter task stop ${id} 로 먼저 멈춘다.`)
      if (t.chatClosed) return this.watch.view(t)
      await closeChat(this.way, this.at(t), t.sessionId)
      return this.watch.view(this.tasks.update(id, { chatClosed: true }))
    })
  }

  /** 같은 워크트리에서 새 채팅으로 다시 맡긴다. 새 작업이 시작한 뒤에 앞 작업을 끝낸다. */
  async retry(id: string, q: CliTaskRetry, caller: CliCaller): Promise<CliTaskStarted> {
    return await this.inTurn(taskId(q.requestId), async (nextId) => {
      const input = hash(['retry', id, q.body, q.agent, q.model, q.effort])
      const known = this.tasks.get(nextId)
      if (known && known.input !== input) throw new LookupError(400, '같은 요청 ID인데 내용이 처음과 다르다.')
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
      throw new LookupError(400, `이미 다시 맡긴 일이다. 새 작업: ${old.retriedBy ?? '(모름)'}`)
    if (isRunning(old.state) || old.worktreeId === null)
      throw new LookupError(400, `아직 일하는 중이다. pitter task stop ${oldId} 로 먼저 멈춘다.`)
    const body = q.body ?? old.body
    if (body === undefined) throw new LookupError(400, '처음 맡긴 본문이 남아 있지 않다. --body-file 로 본문을 준다.')
    const agent = q.agent ?? old.agent
    const { model, effort, permissionMode } = picksAgain(old, q, agent)
    if (effort && !model) throw new LookupError(400, '강도는 모델과 함께 준다.')
    const from = await this.messages.sender(q.from, caller)
    await this.knows(to, agent)
    if (effort) await this.offers(to, old.worktreeId, agent, model!, effort)
    const owner = { hostId: caller.hostId, sessionId: from.sessionId ?? null, chat: from.chat === true }
    // 앞 작업은 곧 끝나므로 세지 않는다.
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

  /** 질문에 답하거나 이어서 맡긴다. 끝난 일은 다시 하는 중이 된다. */
  async send(id: string, q: CliTaskSend, caller: CliCaller): Promise<CliTask> {
    allow(caller, this.at(await this.mine(id, q.from.me, caller)))
    return await this.inTurn(id, async () => {
      const was = this.get(id)
      const digest = hash(q.body)
      const again = was.round.requestId === q.requestId
      if (again && was.round.digest !== digest)
        throw new LookupError(400, '같은 요청 ID인데 본문이 처음과 다르다. 이번 글은 보내지 않았다.')
      if (again && was.round.sent) return this.watch.view(was)
      if (was.state === 'starting') throw new LookupError(400, '아직 시작하지 못한 일이다. task start 를 다시 부른다.')
      const text = again ? was.round.text : await this.nextRound(was, q, caller)
      const t = this.get(id)
      if (!again) {
        if (isOver(t.state))
          this.limit(
            t.owner,
            this.tasks.all().filter((x) => !isOver(x.state)),
          )
        // 이어서 맡겼으면 앞 소식은 이미 안다.
        const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
        // 닫았던 채팅을 사용자가 다시 열었으면 닫음 기록을 지운다.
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

  /** 저장한 글을 보낸다. orca는 거부한 요청 ID에 같은 거부를 되풀이하므로 다음에는 새 ID로 보내게 한다. */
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
    // 멈추면서 목록에서 빠진 채팅은 글을 받으면 다시 열린다(적합성 시험). 닫은 채팅은 열지 않는다.
    const open =
      t.state === 'halted' && !t.chatClosed
        ? undefined
        : this.lookup.session(t.sessionId, t.hostId).catch((e: unknown) => {
            if (e instanceof LookupError && e.status === 404)
              throw new LookupError(
                404,
                `맡은 채팅이 닫혀 있다. 다시 열거나 pitter task retry ${t.id} 로 새 채팅에 다시 맡긴다.`,
              )
            throw e
          })
    const [from] = await Promise.all([this.messages.sender(q.from, caller), open])
    return nextText({ sender: senderLine(from), id: t.id, title: t.title, body: q.body })
  }

  private get(id: string): SavedTask {
    const t = this.tasks.get(id)
    if (!t) throw new LookupError(404, `맡긴 일이 없다: ${id}`)
    return t
  }

  private async mine(id: string, me: string | undefined, caller: CliCaller): Promise<SavedTask> {
    const t = this.get(id)
    if (!(await this.ownedBy(me, caller))(t)) throw new LookupError(403, '이 일을 맡긴 채팅만 쓸 수 있다.')
    return t
  }

  /** 부른 채팅이 맡긴 일인가. 세션 ID를 모르면 같은 기기인지만 본다. 실수를 막는 것이고 신원 증명이 아니다. */
  private async ownedBy(me: string | undefined, caller: CliCaller): Promise<(t: SavedTask) => boolean> {
    const found =
      me && caller.hostId
        ? await this.lookup.sessions({ host: caller.hostId, me }, caller).catch(() => undefined)
        : undefined
    const self = found?.self
    return ({ owner }) =>
      owner.hostId === caller.hostId && (!self || owner.sessionId === null || owner.sessionId === self)
  }

  /** 맡길 곳을 정해 저장한다. 아직 아무것도 만들지 않는다. */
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
    // 여기부터 저장까지는 기다리지 않는다. 동시에 부른 요청이 제한을 함께 넘지 못한다.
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

  /** 그 기기에 있는 에이전트인가. 워크트리를 만든 뒤에 알면 빈 워크트리가 남는다. */
  private async knows(at: At, agent: string): Promise<void> {
    const all = await this.deps.listAgents(this.hosts.connection(at.hostId)).catch((e: unknown) => {
      throw this.messages.failed(at, e, '에이전트 목록을 읽지 못했다')
    })
    if (!all.includes(agent))
      throw new LookupError(400, `${at.host}에 없는 에이전트다: ${agent}. 쓸 수 있는 것: ${all.join(', ')}`)
  }

  /** 새 워크트리가 갈라질 저장소와 브랜치, 그리고 빠질 변경의 수. */
  private async branchOff(
    hostId: string,
    worktreeId: string,
    q: { name: string; base?: string | undefined },
  ): Promise<NonNullable<SavedTask['fresh']>> {
    const { worktrees } = await this.hosts.worktrees(hostId)
    const from = worktrees.find((w) => w.id === worktreeId)
    if (!from) throw new LookupError(404, `워크트리가 없다: ${worktreeId}`)
    const baseBranch = q.base ?? from.branch
    if (!baseBranch) throw new LookupError(400, '이 워크트리에는 브랜치가 없다. --base 로 기준을 정한다.')
    const left = await this.deps.git.status(this.hosts.connection(hostId), worktreeId).then(
      (s) => new Set(s.changes.map((c) => c.path)).size,
      () => null,
    )
    return { repoId: from.repoId, name: q.name, baseBranch, left, setupSkipped: false, baseChanged: false }
  }

  /** 새 채팅 전의 목록에 그 모델이 있으면 강도를 먼저 본다. 목록은 비어 올 때가 있어, 채팅을 만든 뒤에 다시 본다. */
  private async offers(at: At, worktreeId: string, agent: string, model: string, effort: string): Promise<void> {
    const models = await this.deps
      .agentModelCatalog(this.hosts.connection(at.hostId), agent, worktreeId)
      .catch(() => [])
    const efforts = models.find((m) => m.id === model)?.efforts.map((e) => e.value) ?? []
    if (efforts.length && !efforts.includes(effort)) throw noEffort(at, model, effort, efforts)
  }

  /** 만든 채팅이 그 강도로 시작했는가. orca는 모르는 값을 오류 없이 받는다. 아니면 채팅을 닫고 실패한다. */
  private async checkEffort(to: At, t: SavedTask): Promise<void> {
    if (!t.effort || !t.model) return
    const conn = this.hosts.connection(to.hostId)
    try {
      const o = await this.deps.agentOptions(conn, t.sessionId).catch((e: unknown) => {
        throw this.messages.failed(to, e, '강도를 확인하지 못했다')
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
      throw new LookupError(403, '맡은 일을 하는 동안에는 다른 에이전트에게 맡길 수 없다.')
    this.limit(owner, open)
  }

  private limit(owner: SavedTask['owner'], open: SavedTask[]): void {
    const mine = open.filter((t) => t.owner.hostId === owner.hostId && t.owner.sessionId === owner.sessionId)
    if (mine.length >= OPEN_MAX)
      throw new LookupError(
        403,
        '동시에 맡길 수 있는 일은 네 개까지다. 끝난 일을 확인하거나 pitter task drop 으로 정리한다.',
      )
  }

  /** 워크트리, 채팅, 첫 글의 차례로 만든다. 단계마다 저장한다. */
  private async advance(saved: SavedTask, again: boolean): Promise<SavedTask> {
    let t = saved
    const to = this.at(t)
    if (t.fresh && t.worktreeId === null) t = await this.makeWorktree(to, t, t.fresh, again)
    const resume = (e: unknown, what: string): unknown => {
      if (!(e instanceof LookupError)) return e
      // 결과를 모르는 오류에는 명령이 같은 안내를 붙인다.
      const how = e.status === 504 ? '' : ` 이어서 하려면 같은 명령에 --retry ${t.round.requestId} 를 붙인다.`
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
      // 이미 있던 채팅은 앞 요청이 확인했거나 글을 보낸 것이다.
      if (made) await this.checkEffort(to, t)
    } catch (e) {
      if (t.fresh) {
        const err = resume(e, `워크트리는 만들었다(${worktreeId})`)
        if (!(err instanceof LookupError) || err.status === 504) throw err
        throw new LookupError(
          err.status,
          `${err.message} 계속 실패하면 pitter task drop ${t.id} 로 정리하고 --worktree "${worktreeId}" 로 새로 맡긴다.`,
        )
      }
      if (e instanceof LookupError && e.status !== 504 && !again) this.tasks.remove(t.id)
      throw e
    }
    try {
      await this.post(t.id)
    } catch (e) {
      throw resume(e, `채팅은 만들었다(세션 ${sessionId})`)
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
        throw new LookupError(404, `워크트리를 만들었는지 알 수 없고 orca에 기록이 없다. ${hint}`)
      }
      // orca가 만들지 못했다고 답했거나 처음부터 보내지 못했을 때만 지운다.
      if (err instanceof OrcaRpcError || (!replay && !(err instanceof SendOutcomeUnknown))) this.tasks.remove(t.id)
      throw this.messages.failed(to, err, '워크트리를 만들지 못했다')
    }
  }

  private async sameName(hostId: string, repoId: string, name: string): Promise<string> {
    const list = await this.hosts.worktrees(hostId).catch(() => undefined)
    if (!list) return 'pitter worktree list 로 같은 이름의 워크트리가 있는지 확인한 뒤 다시 맡긴다.'
    const found = list.worktrees.find(
      (w) => w.repoId === repoId && (w.branch === name || w.path.split(/[\\/]/).at(-1) === name),
    )
    return found
      ? `같은 이름의 워크트리가 있다. 확인한 뒤 --worktree "${found.id}" 로 맡긴다.`
      : '같은 이름의 워크트리는 없다. --retry 없이 새 요청으로 맡긴다.'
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
