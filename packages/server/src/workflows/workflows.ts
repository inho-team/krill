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

/** Checks the owner and fills in the template. Throws TeamNotFound if there is no such owner. */
export type WorkflowOwners = {
  team(id: string): { workflow: TeamWorkflow; memberIds: string[] }
  member(id: string): unknown
  people(ids: string[]): { id: string; name: string }[]
}

/**
 * Workflows and run records (Pitter's own state). Keeps a default graph and separate work processes for each team and member.
 * Every change announces a snapshot via 'workflows'.
 */
/** Another device made a change first while this one was editing. */
export class WorkflowChanged extends Error {
  constructor() {
    super('The workflow was changed on another device.')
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
    if (!w) throw new TeamNotFound('Workflow', id)
    return w
  }

  list(): Workflow[] {
    return [...this.workflows]
  }

  run(id: string): WorkflowRun {
    const r = this.runs.find((x) => x.id === id)
    if (!r) throw new TeamNotFound('Run', id)
    return r
  }

  /** Returns the owner's workflow. If there is none, creates it from the template. */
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

  /** When the team picks a different template, replaces the existing workflow with the new template and turns it off. If none was created yet, does nothing. */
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
   * Changes the graph. Turns it off if it now has nodes that cannot run.
   * base is the updatedAt from when editing began. If it changed meanwhile, nothing is saved.
   */
  save(id: string, input: WorkflowInput, base?: number): WorkflowsSnapshot {
    const w = this.workflow(id)
    if (base !== undefined && base !== w.updatedAt) throw new WorkflowChanged()
    // The value must differ even for two saves in the same millisecond, so base can tell them apart.
    const next: Workflow = { ...w, ...input, updatedAt: Math.max(this.now(), w.updatedAt + 1) }
    if (unrunnable(next).length > 0) next.on = false
    this.replace(next)
    return this.changed()
  }

  setOn(id: string, on: boolean): WorkflowsSnapshot {
    const w = this.workflow(id)
    const bad = unrunnable(w)
    if (on && bad.length > 0)
      throw new TeamBadInput(`Some nodes cannot run yet: ${bad.map((n) => `${n.id}(${n.kind})`).join(', ')}`)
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

  /** When an owner is deleted, deletes its workflows. */
  dropOwner(scope: WorkflowScope, ownerId: string): void {
    for (const w of this.workflows.filter((x) => x.scope === scope && x.ownerId === ownerId)) this.delete(w.id)
  }

  /** A new run number: one after the highest among the remaining records. */
  nextRunNumber(workflowId: string): number {
    return Math.max(0, ...this.runs.filter((r) => r.workflowId === workflowId).map((r) => r.number)) + 1
  }

  /** Adds or replaces a run record. Keeps only the latest RUNS_KEPT per workflow. */
  putRun(run: WorkflowRun): void {
    const i = this.runs.findIndex((r) => r.id === run.id)
    const runs = [...this.runs]
    if (i >= 0) runs[i] = run
    else runs.push(run)
    // Do not delete running or waiting runs. Delete finished ones from the oldest (startedAt) first.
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
