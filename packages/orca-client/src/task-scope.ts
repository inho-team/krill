import { createHash } from 'node:crypto'
import type { TaskScope, TaskPage, ToolChange } from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const fields = { taskRepos: 'defaultRepoSelection', taskTeams: 'defaultLinearTeamSelection' } as const
const selection = z.array(z.string()).nullish()
const settings = z.object({
  settings: z.object({ defaultRepoSelection: selection, defaultLinearTeamSelection: selection }),
})
const id = z.string().min(1).max(512)
const repo = z.looseObject({
  id,
  displayName: z.string(),
  hiddenAt: z.number().nullish(),
  connectionId: z.string().nullish(),
  executionHostId: z.string().nullish(),
})
const team = z.object({ id, name: z.string(), key: z.string(), workspaceName: z.string().optional() })
type Item = TaskScope['items'][number]
function unique<T extends { id: string }>(rows: T[]) {
  const ids = new Set(rows.map((r) => r.id))
  if (ids.size !== rows.length) throw new Error('The list contains duplicate identifiers.')
  return rows
}
function reposForTasks(rows: z.infer<typeof repo>[], saved: string[] | null) {
  const eligible = orca.getTaskEligibleRepos(unique(rows).filter((r) => r.hiddenAt == null))
  const selected = orca.getInitialTaskRepoSelection(eligible, undefined, saved)
  const items = orca.getTaskProjectPickerGroups(eligible, selected).map(({ repo, sources }) => ({
    id: repo.id,
    name: repo.displayName,
    sources: sources.map((r) => ({
      id: r.id,
      name: r.displayName,
      remote: orca.getRepoExecutionHostId(r) !== 'local',
    })),
  }))
  return { items, selected: [...selected] }
}
function result(
  page: TaskPage,
  state: TaskScope['state'],
  saved: string[] | null,
  items: Item[] = [],
  selected: string[] = [],
  workspace?: string,
): TaskScope {
  const present = new Set(selected)
  const revision = createHash('sha256')
    .update(JSON.stringify([page, workspace, saved, items]))
    .digest('hex')
  return {
    page,
    state,
    items,
    revision,
    selected,
    all: !saved?.length,
    missing: saved?.filter((value) => !present.has(value)).length ?? 0,
  }
}
export async function taskScope(conn: OrcaConnection, page: TaskPage): Promise<TaskScope> {
  const saved = (await callOrca(conn, 'settings.get', undefined, settings)).settings[fields[page]]
  return taskChoices(conn, page, saved)
}
async function taskChoices(
  conn: OrcaConnection,
  page: TaskPage,
  saved: string[] | null | undefined,
): Promise<TaskScope> {
  if (saved === undefined) return result(page, 'unsupported', null)
  if (page === 'taskRepos') {
    const data = await callOrca(conn, 'repo.list', {}, z.object({ repos: z.array(repo) }))
    const { items, selected } = reposForTasks(data.repos, saved)
    return result(page, 'ready', saved, items, selected)
  }
  const status = await callOrca(
    conn,
    'linear.status',
    undefined,
    z.object({
      connected: z.boolean(),
      credentialError: z.string().nullish(),
      selectedWorkspaceId: z.string().nullish(),
      activeWorkspaceId: z.string().nullish(),
    }),
  )
  if (status.credentialError || !status.connected) return result(page, 'disconnected', saved)
  const workspace = status.selectedWorkspaceId ?? status.activeWorkspaceId ?? undefined
  const teams = unique(
    await callOrca(conn, 'linear.listTeams', workspace ? { workspaceId: workspace } : undefined, z.array(team), {
      timeoutMs: 30000,
    }),
  )
  const items = teams.map((t) => ({
    id: t.id,
    name: [t.workspaceName, t.name, t.key].filter(Boolean).join(' · '),
    sources: [],
  }))
  const available = new Set(items.map((t) => t.id))
  const kept = saved?.filter((value) => available.has(value)) ?? []
  return result(page, 'ready', saved, items, kept.length ? kept : [...available], workspace)
}

export async function saveTaskScope(conn: OrcaConnection, edit: Extract<ToolChange, { kind: 'taskSelection' }>) {
  const { page, selection: next } = edit
  const current = await taskScope(conn, page)
  if (current.state !== 'ready' || !current.items.length || current.revision !== edit.revision)
    throw new Error('The list or selection has changed. Reload it.')
  const owners = new Map<string, string>()
  for (const item of current.items) {
    owners.set(item.id, item.id)
    for (const source of item.sources) owners.set(source.id, item.id)
  }
  if (
    next &&
    (next.some((key) => !owners.has(key)) || new Set(next.map((key) => owners.get(key))).size !== next.length)
  )
    throw new Error('Choose only one repository per project.')
  const key = fields[page]
  await callOrca(conn, 'settings.update', { [key]: next }, z.object({ settings: z.unknown() }))
  const stored = (await callOrca(conn, 'settings.get', undefined, settings)).settings[key]
  if (JSON.stringify(stored) !== JSON.stringify(next))
    throw new Error('Could not confirm that the task filter was saved.')
  return taskChoices(conn, page, stored)
}
