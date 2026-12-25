import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import {
  RUNS_KEPT,
  unrunnable,
  workflowTemplate,
  type TeamWorkflow,
  type Workflow,
  type WorkflowInput,
  type WorkflowRun,
  type WorkflowScope,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { TeamBadInput, TeamNotFound } from '../teams/teams.js'

type DocStore = Pick<Store, 'workflows' | 'workflowRuns' | 'transaction' | 'afterCommit'>

/** 주인 확인과 틀 채우기. 없는 주인이면 TeamNotFound를 던진다. */
export type WorkflowOwners = {
  team(id: string): { workflow: TeamWorkflow; memberIds: string[] }
  member(id: string): unknown
  people(ids: string[]): { id: string; name: string }[]
}

/**
 * 워크플로우와 실행 기록(Pitter 고유 상태). 팀과 팀원마다 기본 그래프와 별도 업무 프로세스를 보관한다.
 * 바뀔 때마다 'workflows'로 스냅샷을 알린다.
 */
/** 고치는 사이 다른 기기가 먼저 바꿨다. */
export class WorkflowChanged extends Error {
  constructor() {
    super('다른 기기에서 워크플로우를 바꿨습니다.')
  }
}

export class WorkflowsService extends EventEmitter {
  private workflows: Workflow[]
  private runs: WorkflowRun[]

  constructor(
    private readonly store: DocStore,
    private readonly owners: WorkflowOwners,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {
    super()
    this.workflows = store.workflows.list()
    this.runs = store.workflowRuns.list().sort((a, b) => a.startedAt - b.startedAt)
  }

  snapshot(): WorkflowsSnapshot {
    return { workflows: this.workflows.map((w) => ({ ...w })), runs: this.runs.map((r) => ({ ...r })) }
  }

  workflow(id: string): Workflow {
    const w = this.workflows.find((x) => x.id === id)
    if (!w) throw new TeamNotFound('워크플로우', id)
    return w
  }

  list(): Workflow[] {
    return [...this.workflows]
  }

  run(id: string): WorkflowRun {
    const r = this.runs.find((x) => x.id === id)
    if (!r) throw new TeamNotFound('실행', id)
    return r
  }

  /** 주인의 워크플로우를 돌려준다. 없으면 틀로 만든다. */
  ensure(scope: WorkflowScope, ownerId: string, process?: WorkflowInput): WorkflowsSnapshot {
    if (!process && this.workflows.some((w) => !w.process && w.scope === scope && w.ownerId === ownerId))
      return this.snapshot()
    const tpl =
      scope === 'team'
        ? this.teamTemplate(ownerId)
        : (this.owners.member(ownerId), workflowTemplate('member', 'routine', this.owners.people([ownerId])))
    const wf: Workflow = {
      id: this.newId(),
      scope,
      ownerId,
      on: false,
      updatedAt: this.now(),
      ...(process ? { ...process, process: true } : tpl),
    }
    this.saveWf(wf)
    this.workflows.push(wf)
    return this.changed()
  }

  private teamTemplate(teamId: string) {
    const t = this.owners.team(teamId)
    return workflowTemplate('team', t.workflow, this.owners.people(t.memberIds))
  }

  /** 팀이 고른 틀이 바뀌면 만들어 둔 워크플로우를 새 틀로 바꾸고 끈다. 아직 만들지 않았으면 그대로 둔다. */
  retemplate(teamId: string): void {
    const w = this.workflows.find((x) => !x.process && x.scope === 'team' && x.ownerId === teamId)
    if (!w) return
    const next = { ...w, ...this.teamTemplate(teamId), on: false, updatedAt: this.now() }
    this.saveWf(next)
    this.store.afterCommit(() => {
      this.workflows = this.workflows.map((x) => (x.id === w.id ? next : x))
      this.changed()
    })
  }

  /**
   * 그래프를 바꾼다. 실행 못 하는 노드가 생기면 끈다.
   * base는 고치기 시작할 때의 updatedAt이다. 그사이 바뀌었으면 저장하지 않는다.
   */
  save(id: string, input: WorkflowInput, base?: number): WorkflowsSnapshot {
    const w = this.workflow(id)
    if (base !== undefined && base !== w.updatedAt) throw new WorkflowChanged()
    // 같은 밀리초에 두 번 저장해도 값이 달라야 base로 가릴 수 있다.
    const next: Workflow = { ...w, ...input, updatedAt: Math.max(this.now(), w.updatedAt + 1) }
    if (unrunnable(next).length > 0) next.on = false
    this.replace(next)
    return this.changed()
  }

  setOn(id: string, on: boolean): WorkflowsSnapshot {
    const w = this.workflow(id)
    const bad = unrunnable(w)
    if (on && bad.length > 0)
      throw new TeamBadInput(`아직 실행할 수 없는 노드가 있다: ${bad.map((n) => `${n.id}(${n.kind})`).join(', ')}`)
    this.replace({ ...w, on, updatedAt: Math.max(this.now(), w.updatedAt + 1) })
    return this.changed()
  }

  delete(id: string): WorkflowsSnapshot {
    this.workflow(id)
    this.store.workflows.delete(id)
    this.store.afterCommit(() => {
      this.workflows = this.workflows.filter((w) => w.id !== id)
      this.emit('deleted', id)
      this.changed()
    })
    return this.snapshot()
  }

  /** 주인이 지워지면 그 워크플로우를 지운다. */
  dropOwner(scope: WorkflowScope, ownerId: string): void {
    for (const w of this.workflows.filter((x) => x.scope === scope && x.ownerId === ownerId)) this.delete(w.id)
  }

  /** 새 실행 번호. 남은 기록 중 가장 큰 번호 다음. */
  nextRunNumber(workflowId: string): number {
    return Math.max(0, ...this.runs.filter((r) => r.workflowId === workflowId).map((r) => r.number)) + 1
  }

  /** 실행 기록을 넣거나 바꾼다. 워크플로우마다 최근 RUNS_KEPT개만 남긴다. */
  putRun(run: WorkflowRun): void {
    const i = this.runs.findIndex((r) => r.id === run.id)
    const runs = [...this.runs]
    if (i >= 0) runs[i] = run
    else runs.push(run)
    // 돌거나 기다리는 실행은 지우지 않는다. 끝난 실행 중 오래된(startedAt) 것부터 지운다.
    const mine = runs.filter((r) => r.workflowId === run.workflowId)
    const finished = mine
      .filter((r) => r.status !== 'running' && r.status !== 'waiting')
      .sort((x, y) => x.startedAt - y.startedAt)
    const expired = new Set(finished.slice(0, Math.max(0, mine.length - RUNS_KEPT)).map((r) => r.id))
    this.store.transaction(() => {
      this.store.workflowRuns.save(run.id, run, run.startedAt)
      for (const id of expired) this.store.workflowRuns.delete(id)
    })
    this.runs = runs.filter((r) => !expired.has(r.id))
    this.changed()
  }

  private replace(w: Workflow): void {
    this.saveWf(w)
    this.workflows = this.workflows.map((x) => (x.id === w.id ? w : x))
  }

  private saveWf(w: Workflow): void {
    this.store.workflows.save(w.id, w, w.updatedAt)
  }

  private changed(): WorkflowsSnapshot {
    const snap = this.snapshot()
    this.emit('workflows', snap)
    return snap
  }
}
