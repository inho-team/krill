import { mcpCatalogId } from './mcp-catalog.js'
import * as z from 'zod'
import { McpAgent, type ToolData } from '@pitter/protocol'
import { callOrca, type OrcaConnection } from './rpc.js'

const key = z
  .string()
  .min(1)
  .max(512)
  .refine((v) => !v.includes('::') && !v.startsWith('worktree:'))
const scope = z.object({ later: z.boolean(), on: z.array(key).max(1000), off: z.array(key).max(1000) }).refine((s) => {
  const off = new Set(s.off)
  return !s.on.some((k) => off.has(k))
})
const list = z.object({
  servers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      detail: z.string().optional(),
      transport: z.enum(['http', 'command']),
      agentsOff: z.array(z.string()),
      sharedProcess: z.boolean(),
      signIn: z
        .object({ state: z.enum(['signed-in', 'signed-out', 'lost']), limited: z.boolean().optional() })
        .optional(),
      keyMissing: z.boolean().optional(),
      plugin: z.unknown().optional(),
      workspaces: scope.optional(),
    }),
  ),
  agentFiles: z.record(z.string(), z.boolean()),
  projectBoundBotHomeKeys: z.array(key).optional(),
})

export async function workspaceCatalog(conn: OrcaConnection, blocked: string[]) {
  const [repos, folders] = await Promise.all([
    callOrca(
      conn,
      'repo.list',
      {},
      z.object({
        repos: z.array(
          z.object({
            id: key,
            displayName: z.string(),
            hiddenAt: z.number().nullish(),
            connectionId: z.string().nullish(),
          }),
        ),
      }),
    ),
    callOrca(
      conn,
      'folderWorkspace.list',
      undefined,
      z.object({
        folderWorkspaces: z.array(z.object({ id: key, name: z.string(), isArchived: z.boolean().optional() })),
      }),
    ),
  ])
  const all = [
    ...repos.repos
      .filter((r) => !r.connectionId)
      .map((r) => ({ id: r.id, name: r.displayName, hidden: r.hiddenAt != null })),
    ...folders.folderWorkspaces.map((f) => ({ id: key.parse('folder:' + f.id), name: f.name, hidden: !!f.isArchived })),
  ]
  if (new Set(all.map((p) => p.id)).size !== all.length) throw new Error('Duplicate workspace IDs.')
  return { keys: all.map((p) => p.id), visible: all.filter((p) => !p.hidden && !blocked.includes(p.id)) }
}
type Scope = z.infer<typeof scope>
function active(s: Scope, k: string) {
  return s.on.includes(k) || (s.later && !s.off.includes(k))
}
export function updateScope(base: Scope, keys: string[], target: string | null, enabled: boolean) {
  // Changing the default for newly added workspaces keeps existing choices and hidden entries.
  const later = target === null ? enabled : base.later
  const known = new Set([...base.on, ...base.off, ...keys])
  const exceptions = [...known].filter((k) => (target === k ? enabled : active(base, k)) !== later)
  return scope.parse({ later, on: later ? [] : exceptions, off: later ? exceptions : [] })
}
export function mcpList(conn: OrcaConnection) {
  return callOrca(conn, 'mcpServers.list', {}, list)
}
async function read(conn: OrcaConnection) {
  const data = await mcpList(conn)
  const catalog = data.servers.some((s) => s.workspaces && !s.plugin && !s.keyMissing)
    ? await workspaceCatalog(conn, data.projectBoundBotHomeKeys ?? []).catch(() => null)
    : null
  return { ...data, catalog }
}
export async function mcpPage(conn: OrcaConnection): Promise<Extract<ToolData, { page: 'mcp' }>> {
  const { servers, agentFiles, catalog } = await read(conn)
  return {
    page: 'mcp',
    items: servers.map(({ plugin, keyMissing, workspaces, detail, ...s }) => {
      const catalogId = mcpCatalogId({ ...s, detail })
      const locked = !!(plugin || keyMissing)
      return {
        ...s,
        ...(catalogId ? { catalogId } : {}),
        ...(plugin ? { plugin: true } : {}),
        ...(keyMissing ? { keyMissing: true } : {}),
        locked,
        scope:
          !locked && workspaces && catalog
            ? {
                later: workspaces.later,
                projects: catalog.visible.map(({ id, name }) => ({ id, name, enabled: active(workspaces, id) })),
              }
            : null,
      }
    }),
    allowed: McpAgent.options.filter(
      (a) => !['grok', 'cursor', 'droid', 'antigravity'].includes(a) || agentFiles[a] === true,
    ),
  }
}
export async function changeMcpScope(conn: OrcaConnection, id: string, target: string | null, enabled: boolean) {
  const { servers, catalog } = await read(conn)
  const server = servers.find((s) => s.id === id)
  const base = server?.workspaces
  if (
    !catalog ||
    !base ||
    server?.plugin ||
    server?.keyMissing ||
    (target !== null && !catalog.visible.some((p) => p.id === target)) ||
    (target === null ? base.later : active(base, target)) === enabled
  )
    throw new Error('Check the workspace settings again.')
  const workspaces = updateScope(base, catalog.keys, target, enabled)
  await callOrca(conn, 'mcpServers.setWorkspaces', { id, base, workspaces }, z.unknown())
  return mcpPage(conn)
}
