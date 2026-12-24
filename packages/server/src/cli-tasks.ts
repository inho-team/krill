import { createHash, randomUUID } from 'node:crypto'
import { OrcaRpcError, SendOutcomeUnknown, SendRefused } from '@pitter/orca-client'
import type { CliTask, CliTaskSend, CliTaskStart, CliTaskStarted } from '@pitter/protocol'
import { allow, type CliCaller } from './cli-caller.js'
import { LookupError, type At, type CliLookup } from './cli-lookup.js'
import { senderLine, settled, type CliMessages } from './cli-messages.js'
import type { HostsService } from './hosts-service.js'
import type { OrcaDeps } from './orca-deps.js'
import { isOver, type SavedTask, type TaskStore } from './task-store.js'
import { firstText, nextText } from './task-text.js'

/** 맡긴 일을 살피는 쪽(TaskWatch). */
export type TaskWatchPort = {
  /** 곧 다시 살핀다. */
  check(id: string): void
  view(t: SavedTask): CliTask
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
}

/** 한 채팅이 동시에 맡기는 일의 수. */
const OPEN_MAX = 4

const taskId = (requestId: string) => `tk_${requestId}`
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')

/** pitter task 명령. 작업은 orca를 부르기 전에 저장하고, 다시 부르면 저장한 단계부터 잇는다. */
export class CliTasks {
  /** 작업마다 한 번에 하나씩 바꾼다. 응답을 기다리다 끊고 다시 부른 요청이 겹치지 않게 한다. */
  private readonly turns = new Map<string, Promise<unknown>>()

  constructor(
    private readonly hosts: HostsService,
    private readonly lookup: CliLookup,
    private readonly messages: CliMessages,
    private readonly deps: OrcaDeps,
    private readonly tasks: TaskStore,
    private readonly watch: TaskWatchPort,
  ) {}

  async start(q: CliTaskStart, caller: CliCaller): Promise<CliTaskStarted> {
    return await this.inTurn(taskId(q.requestId), async (id) => {
      const input = hash([q.title, q.body, q.agent, q.model, q.host, q.worktreeId, q.fresh])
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
        this.tasks.update(id, { state: 'working', round: { requestId: q.requestId, text, sent: false, digest }, news })
      }
      try {
        await this.post(id)
      } catch (e) {
        const sure = e instanceof LookupError && e.status !== 504
        if (sure && !again) this.tasks.update(id, { state: t.state, round: t.round, news: t.news })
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
    const [from] = await Promise.all([
      this.messages.sender(q.from, caller),
      this.lookup.session(t.sessionId, t.hostId).catch((e: unknown) => {
        if (e instanceof LookupError && e.status === 404)
          throw new LookupError(404, '맡은 채팅이 닫혀 있다. 다시 열거나 새 일로 맡긴다.')
        throw e
      }),
    ])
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
    const fresh = q.fresh && (await this.branchOff(place.hostId, place.id, q.fresh))
    const owner = { hostId: caller.hostId, sessionId: from.sessionId ?? null, chat: from.chat === true }
    // 여기부터 저장까지는 기다리지 않는다. 동시에 부른 요청이 제한을 함께 넘지 못한다.
    this.admit(owner, from.sessionId ?? q.from.me)
    const at = Date.now()
    const t: SavedTask = {
      id,
      title: q.title,
      agent: q.agent,
      ...(q.model ? { model: q.model } : {}),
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

  private admit(owner: SavedTask['owner'], me: string | undefined): void {
    const open = this.tasks.all().filter((t) => !isOver(t.state))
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
    const { sessionId, agent, model } = t
    const worktreeId = t.worktreeId!
    try {
      await this.messages.openChat(to, { sessionId, worktreeId, agent, ...(model ? { model } : {}) })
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
