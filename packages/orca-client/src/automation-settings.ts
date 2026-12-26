import {
  AutomationRun,
  AutomationTiming,
  isWorktreeName,
  type AutomationOptions,
  type AutomationPage,
  type ToolChange,
} from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'

type Edit = Extract<ToolChange, { kind: `schedule${string}` }>

const str = z.string(),
  num = z.number()
const schedules = z.object({
  automations: z.array(
    z.object({
      id: str,
      name: str,
      enabled: z.boolean(),
      updatedAt: num,
      nextRunAt: num.nullable(),
      agentId: str,
      timezone: str,
      rrule: str.optional(),
      missedRunGraceMinutes: num.optional(),
      on: z.array(z.unknown()).nullish(),
      once: z.unknown().optional(),
      bot: z.unknown().optional(),
    }),
  ),
  items: z
    .array(
      z.object({
        automationId: str,
        selector: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('self') }),
          z.object({ kind: z.literal('ssh'), targetId: str, targetGeneration: num }),
          z.object({ kind: z.literal('orphan') }),
        ]),
      }),
    )
    .optional(),
})
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Check the automation and the device it runs on again.')
}
async function read(conn: OrcaConnection) {
  const data = await callOrca(conn, 'automation.list', {}, schedules)
  const owners = new Map(data.items?.map((i) => [i.automationId, i.selector]))
  check(
    owners.size === (data.items?.length ?? 0) &&
      new Set(data.automations.map((a) => a.id)).size === data.automations.length,
  )
  const items = data.automations.map(({ on, once, bot, rrule, missedRunGraceMinutes, ...a }) => {
    const locked = !owners.has(a.id) || owners.get(a.id)?.kind === 'orphan'
    const timing = AutomationTiming.safeParse({ name: a.name, timezone: a.timezone, rrule, missedRunGraceMinutes })
    return {
      ...a,
      locked,
      ...(!locked && !bot && !once && !on?.length && timing.success ? { timing: timing.data } : {}),
    }
  })
  return { items, owners }
}
export async function automationPage(conn: OrcaConnection): Promise<AutomationPage> {
  return { page: 'automations', items: (await read(conn)).items }
}
async function options(conn: OrcaConnection): Promise<AutomationOptions> {
  const { repos } = await callOrca(
    conn,
    'repo.list',
    {},
    z.object({
      repos: z.array(
        z.looseObject({
          id: str,
          displayName: str,
          connectionId: str.nullish(),
          executionHostId: str.nullish(),
          hiddenAt: num.nullish(),
          kind: str.optional(),
        }),
      ),
    }),
  )
  const { worktrees, truncated } = await callOrca(
    conn,
    'worktree.list',
    { limit: 1000 },
    z.object({
      worktrees: z.array(
        z.object({
          id: str,
          repoId: str,
          displayName: str.optional(),
          branch: str,
          isArchived: z.boolean().optional(),
        }),
      ),
      truncated: z.boolean().optional(),
    }),
  )
  check(
    new Set(repos.map((r) => r.id)).size === repos.length &&
      new Set(worktrees.map((w) => w.id)).size === worktrees.length,
  )
  const projects = repos
    .filter((r) => r.hiddenAt == null && !r.connectionId && orca.getRepoExecutionHostId(r) === 'local')
    .map((r) => ({
      id: r.id,
      name: r.displayName,
      folder: r.kind === 'folder',
      workspaces: worktrees
        .filter((w) => w.repoId === r.id && !w.isArchived)
        .map((w) => ({ id: w.id, name: w.displayName || w.branch || w.id })),
    }))
  return {
    projects,
    agents: Object.entries(orca.TUI_AGENT_DISPLAY_NAMES).map(([id, name]) => ({ id, name })),
    truncated: !!truncated,
  }
}
export async function changeAutomation(conn: OrcaConnection, e: Edit): Promise<AutomationPage> {
  if (e.kind === 'scheduleNew') return { ...(await automationPage(conn)), options: await options(conn) }
  if (e.kind === 'scheduleCreate') {
    const { workspace, repoId, ...draft } = e.draft
    if (orca.getAutomationScheduleInputError(draft.rrule)) return { ...(await automationPage(conn)), invalidRule: true }
    const choices = await options(conn)
    const repo = choices.projects.find((p) => p.id === repoId)
    check(repo && choices.agents.some((a) => a.id === draft.agentId))
    if (workspace.mode === 'existing') check(repo.workspaces.some((w) => w.id === workspace.id))
    else check(!repo.folder && (!workspace.baseBranch || isWorktreeName(workspace.baseBranch)))
    await callOrca(
      conn,
      'automation.create',
      {
        ...draft,
        creationKey: e.creationKey,
        timezoneExplicit: true,
        destination: { selector: { kind: 'self' } },
        repo: 'id:' + repoId,
        workspaceMode: workspace.mode,
        ...(workspace.mode === 'existing'
          ? { workspace: 'id:' + workspace.id, reuseSession: workspace.reuseSession }
          : { baseBranch: workspace.baseBranch, setupDecision: workspace.setupDecision }),
      },
      z.object({ automation: z.object({ id: str }) }),
    )
    return automationPage(conn)
  }
  const { items, owners } = await read(conn)
  const item = items.find((a) => a.id === e.id)
  check(item && !item.locked && item.updatedAt === e.updatedAt)
  const expectedOwner = { selector: owners.get(e.id) }
  if (e.kind === 'scheduleRuns') {
    const history = await callOrca(
      conn,
      'automation.runs',
      { automationId: e.id, expectedOwner, limit: 20, preview: true, ...(e.cursor ? { cursor: e.cursor } : {}) },
      z.object({ runs: z.array(AutomationRun), nextCursor: str.nullish() }),
    )
    check(history.runs.every((r) => r.automationId === e.id))
    return { page: 'automations', items, history: { id: e.id, ...history } }
  }
  const base = { id: e.id, expectedOwner }
  if (e.kind === 'scheduleDelete') {
    check(item.timing && !item.enabled)
    await callOrca(conn, 'automation.delete', base, z.unknown())
  } else if (e.kind === 'schedule') {
    check(item.enabled !== e.enabled)
    await callOrca(conn, 'automation.update', { ...base, updates: { enabled: e.enabled } }, z.unknown())
  } else {
    const prev = item.timing
    check(prev)
    if (e.timing.rrule !== prev.rrule && orca.getAutomationScheduleInputError(e.timing.rrule))
      return { page: 'automations', items, invalidRule: true }
    // Only changed fields may be sent, to keep the existing time zone tracking, start date and run options.
    const updates = {
      ...Object.fromEntries(Object.entries(e.timing).filter(([k, v]) => prev[k as keyof AutomationTiming] !== v)),
      ...(prev.timezone !== e.timing.timezone ? { timezoneExplicit: true } : {}),
      ...(e.prompt ? { prompt: e.prompt } : {}),
    }
    check(Object.keys(updates).length)
    await callOrca(conn, 'automation.update', { ...base, updates }, z.unknown())
  }
  return automationPage(conn)
}
