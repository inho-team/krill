import { mcpCatalog, mcpCatalogUrl } from './mcp-catalog.js'
import { McpFound, McpSessions } from '@pitter/protocol'
import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { mcpReturnQuery, type McpOperation, type McpState, type ToolData } from '@pitter/protocol'
import { mcpList, mcpPage, workspaceCatalog } from './mcp-scope.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const s = z.string()
const rows = z.array(z.object({ key: s, configured: z.boolean() }))
const details = z.object({
  id: s,
  version: s.regex(/^[a-f0-9]{64}$/),
  server: z.union([
    z.object({ name: s, url: s, headers: rows }),
    z.object({ name: s, command: s, args: z.array(s), env: rows }),
  ]),
})
const attempt = z.object({
  flowId: s.min(1).max(64),
  revision: z.number().int().nonnegative().optional(),
  expiresAt: z.number(),
  state: z.enum(['waiting', 'finishing', 'done', 'failed']),
  authorizationUrl: s.optional(),
  redirectUri: s.optional(),
})
type Login = NonNullable<McpState['login']> & { flowId: string; revision: number }
const checks = new WeakMap<OrcaConnection, Set<string>>()
const logins = new WeakMap<OrcaConnection, Login>()
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Check the MCP settings again.')
}
async function preview(conn: OrcaConnection, source: string) {
  const response = await callOrca(
    conn,
    'mcpServers.previewPaste',
    { source },
    z.object({ servers: z.array(z.object({ name: s, transport: z.enum(['http', 'command']) })).min(1) }),
  )
  return response.servers
}
async function projects(conn: OrcaConnection) {
  const list = await mcpList(conn)
  return (await workspaceCatalog(conn, list.projectBoundBotHomeKeys ?? [])).visible.map(({ id, name }) => ({
    id,
    name,
  }))
}
async function complete(conn: OrcaConnection, e: Extract<McpOperation, { op: 'finish' | 'cancel' }>) {
  const login = logins.get(conn)
  check(login && login.token === e.token)
  const { flowId } = login
  if (e.op === 'cancel') {
    logins.delete(conn)
    await callOrca(conn, 'mcpServers.signIn.cancel', { flowId }, z.unknown())
    return mcpPage(conn)
  }
  check(!login.routed)
  check(Date.now() < login.expiresAt && mcpReturnQuery(login.redirectUri + '?' + e.query, login) === e.query)
  logins.delete(conn)
  const result = await callOrca(conn, 'mcpServers.signIn.finish', { flowId, query: e.query }, attempt, {
    timeoutMs: 60000,
  })
  return { ...(await mcpPage(conn)), loginFailed: result.flowId !== flowId || result.state !== 'done' }
}
type ManagedPage = Extract<ToolData, { page: 'mcp' }>
type Operation<K extends McpOperation['op']> = Extract<McpOperation, { op: K }>
export async function manageMcp(conn: OrcaConnection, e: McpOperation): Promise<Extract<ToolData, { page: 'mcp' }>> {
  switch (e.op) {
    case 'catalog':
    case 'catalogAdd':
      return catalog(conn, e)
    case 'discover':
    case 'move':
    case 'copy':
      return importFromAgents(conn, e)
    case 'sessions':
    case 'restart':
      return staleSessions(conn, e)
    case 'cancelCheck':
    case 'check':
      return checkConnection(conn, e)
    case 'waitLogin':
      return waitForLogin(conn, e)
    case 'preview':
    case 'add':
    case 'files':
      return addFromSource(conn, e)
    case 'finish':
    case 'cancel':
      return complete(conn, e)
    default:
      return changeServer(conn, e)
  }
}
async function catalog(conn: OrcaConnection, e: Operation<'catalog' | 'catalogAdd'>): Promise<ManagedPage> {
  switch (e.op) {
    case 'catalog':
      return { ...(await mcpPage(conn)), catalogProjects: await projects(conn).catch(() => null) }
    case 'catalogAdd': {
      const entry = mcpCatalog.find((x) => x.id === e.entry)
      check(entry)
      const url = mcpCatalogUrl(entry, e.site)
      check(url)
      // A GitHub token is allowed only for the pinned GitHub entry and its address.
      const headers: { key: string; value: string }[] = []
      if (entry.headers) {
        check(entry.id === 'github' && entry.headers.length === 1 && e.credential)
        const token = e.credential.replace(/^Bearer +/i, '')
        check(token && !/\s/.test(token))
        const header = entry.headers[0]!
        headers.push({ key: header.key, value: header.value + token })
      } else check(!e.credential)
      const current = await mcpPage(conn)
      check(!current.items.some((i) => i.name === e.name || i.catalogId === e.entry))
      if (e.workspace) check((await projects(conn)).some((p) => p.id === e.workspace))
      await callOrca(
        conn,
        'mcpServers.add',
        {
          config: { name: e.name, url, transport: 'http', headers },
          ...(e.workspace ? { workspaces: { later: false, on: [e.workspace], off: [] } } : {}),
        },
        z.unknown(),
        { timeoutMs: 60000 },
      )
      return mcpPage(conn)
    }
  }
}
async function importFromAgents(
  conn: OrcaConnection,
  e: Operation<'discover' | 'move' | 'copy'>,
): Promise<ManagedPage> {
  switch (e.op) {
    case 'discover':
    case 'move':
    case 'copy': {
      const { servers } = await callOrca(conn, 'mcpServers.discover', {}, z.object({ servers: z.array(McpFound) }))
      if (e.op === 'discover') return { ...(await mcpPage(conn)), found: servers }
      const row = servers.find((r) => r.key === e.entry.key)
      check(row?.movable && isDeepStrictEqual(row, e.entry))
      const agents = row.removesFrom ?? row.agents
      if (e.op === 'move') check(agents.length > 0 && agents.every((a) => row.agents.includes(a)))
      await callOrca(
        conn,
        'mcpServers.' + e.op,
        e.op === 'move' ? { key: row.key, agents } : { key: row.key },
        z.unknown(),
        { timeoutMs: 60000 },
      )
      return mcpPage(conn)
    }
  }
}
async function staleSessions(conn: OrcaConnection, e: Operation<'sessions' | 'restart'>): Promise<ManagedPage> {
  switch (e.op) {
    case 'sessions':
    case 'restart': {
      const sessions = await callOrca(conn, 'mcpServers.sessions.stale', {}, McpSessions)
      if (e.op === 'sessions') return { ...(await mcpPage(conn)), sessions }
      check(sessions.restartable > 0 && isDeepStrictEqual(sessions, e.previous))
      const restarted = await callOrca(
        conn,
        'mcpServers.sessions.restart',
        {},
        z.object({ restarted: z.number(), skipped: z.number() }),
        { timeoutMs: 120000 },
      )
      return { ...(await mcpPage(conn)), restarted }
    }
  }
}
async function checkConnection(conn: OrcaConnection, e: Operation<'cancelCheck' | 'check'>): Promise<ManagedPage> {
  switch (e.op) {
    case 'cancelCheck': {
      if (checks.get(conn)?.delete(e.token))
        await callOrca(conn, 'mcpServers.cancelProblems', { requestId: 'pitter-' + e.token }, z.unknown())
      return mcpPage(conn)
    }
    case 'check': {
      const active = checks.get(conn) ?? new Set<string>()
      check(!active.has(e.token))
      active.add(e.token)
      checks.set(conn, active)
      try {
        const page = await mcpPage(conn)
        check(
          page.items.some(
            (i) =>
              !i.locked &&
              i.id === e.id &&
              i.name === e.name &&
              i.transport === e.transport &&
              !i.agentsOff.includes(e.agent),
          ),
        )
        check(active.has(e.token))
        const { problems } = await callOrca(
          conn,
          'mcpServers.problems',
          {
            agent: e.agent,
            scope: e.transport === 'http' ? 'remote' : 'all',
            ids: [e.id],
            requestId: 'pitter-' + e.token,
          },
          z.object({ problems: z.record(s, z.object({ kind: z.enum(['sign-in', 'failed', 'unconfirmed']) })) }),
          { timeoutMs: 90000 },
        )
        check(active.has(e.token))
        return { ...page, health: problems[e.id]?.kind ?? 'clear' }
      } finally {
        active.delete(e.token)
      }
    }
  }
}
async function waitForLogin(conn: OrcaConnection, e: Operation<'waitLogin'>): Promise<ManagedPage> {
  switch (e.op) {
    case 'waitLogin': {
      const login = logins.get(conn)
      check(login?.routed && login.token === e.token)
      const { flowId, revision } = login
      if (Date.now() >= login.expiresAt) {
        logins.delete(conn)
        await callOrca(conn, 'mcpServers.signIn.cancel', { flowId }, z.unknown()).catch(() => undefined)
        return { ...(await mcpPage(conn)), loginFailed: true }
      }
      const next = await callOrca(conn, 'mcpServers.signIn.wait', { flowId, afterRevision: revision }, attempt, {
        timeoutMs: 30000,
      })
      check(
        logins.get(conn) === login &&
          next.flowId === flowId &&
          next.revision !== undefined &&
          next.revision >= login.revision,
      )
      if (next.state === 'done' || next.state === 'failed') {
        logins.delete(conn)
        return { ...(await mcpPage(conn)), loginFailed: next.state === 'failed' }
      }
      login.revision = next.revision
      const page = await mcpPage(conn)
      check(logins.get(conn) === login)
      return {
        ...page,
        login: {
          token: login.token,
          routed: true,
          expiresAt: login.expiresAt,
          authorizationUrl: login.authorizationUrl,
          redirectUri: login.redirectUri,
        },
      }
    }
  }
}
async function addFromSource(conn: OrcaConnection, e: Operation<'preview' | 'add' | 'files'>): Promise<ManagedPage> {
  switch (e.op) {
    case 'preview': {
      const servers = await preview(conn, e.source)
      return { ...(await mcpPage(conn)), preview: { servers, projects: await projects(conn).catch(() => null) } }
    }
    case 'add': {
      const servers = await preview(conn, e.source)
      check(
        servers.length === e.preview.length &&
          servers.every((v, i) => v.name === e.preview[i]?.name && v.transport === e.preview[i]?.transport),
      )
      check(!e.name || servers.length === 1)
      if (e.workspace) check((await projects(conn)).some((p) => p.id === e.workspace))
      await callOrca(
        conn,
        'mcpServers.add',
        {
          source: e.source,
          ...(e.name ? { name: e.name } : {}),
          ...(e.workspace ? { workspaces: { later: false, on: [e.workspace], off: [] } } : {}),
        },
        z.unknown(),
        { timeoutMs: 60000 },
      )
      return mcpPage(conn)
    }
    case 'files': {
      const { agentFiles } = await mcpList(conn)
      check(agentFiles[e.agent] === !e.allowed)
      await callOrca(conn, 'mcpServers.agentFiles.allow', { agent: e.agent, allowed: e.allowed }, z.unknown())
      return mcpPage(conn)
    }
  }
}
async function changeServer(
  conn: OrcaConnection,
  e: Operation<'remove' | 'login' | 'logout' | 'details' | 'update'>,
): Promise<ManagedPage> {
  const { id } = e
  const item = (await mcpList(conn)).servers.find((i) => i.id === id)
  check(item && !item.plugin && item.name === e.name)
  if (e.op === 'remove') {
    await callOrca(conn, 'mcpServers.remove', { id }, z.unknown())
    return mcpPage(conn)
  }
  if (e.op === 'login' || e.op === 'logout') {
    check(item.signIn && !item.keyMissing && item.transport === 'http')
    if (e.op === 'logout') {
      check(item.signIn.state === 'signed-in')
      await callOrca(conn, 'mcpServers.signOut', { id }, z.unknown())
      return mcpPage(conn)
    }
    check(item.signIn.state !== 'signed-in')
    return startLogin(conn, e)
  }
  return editServer(conn, e, item.transport)
}
async function startLogin(conn: OrcaConnection, e: Operation<'login'>): Promise<ManagedPage> {
  const { id } = e
  const page = await mcpPage(conn)
  const a = await callOrca(conn, 'mcpServers.signIn.start', { id, mode: e.routed ? 'routed' : 'paste' }, attempt, {
    timeoutMs: 60000,
  })
  if (a.state === 'done') return mcpPage(conn)
  if (a.state === 'failed') return { ...page, loginFailed: true }
  check(a.state === 'waiting' && a.authorizationUrl && a.redirectUri && a.expiresAt > Date.now())
  const auth = new URL(a.authorizationUrl)
  check(
    auth.protocol === 'https:' &&
      !auth.username &&
      !auth.password &&
      auth.searchParams.get('state') &&
      /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(a.redirectUri),
  )
  const login = {
    token: randomUUID(),
    ...(e.routed ? { routed: true } : {}),
    authorizationUrl: a.authorizationUrl,
    redirectUri: a.redirectUri,
    expiresAt: a.expiresAt,
  }
  logins.set(conn, { ...login, flowId: a.flowId, revision: a.revision ?? 0 })
  return { ...page, login }
}
async function editServer(
  conn: OrcaConnection,
  e: Operation<'remove' | 'details' | 'update'>,
  transport: string,
): Promise<ManagedPage> {
  const { id } = e
  const d = await callOrca(conn, 'mcpServers.details', { id }, details)
  const server = d.server
  check(d.id === id && server.name === e.name && 'url' in server === (transport === 'http'))
  const keys = 'url' in server ? server.headers : server.env
  if (e.op === 'details') return { ...(await mcpPage(conn)), details: { version: d.version, keys } }
  check(e.op === 'update' && d.version === e.version)
  // When the server address or arguments are replaced, the previous target's credentials are not reused.
  const dest = e.location ?? ('url' in server ? { url: server.url } : { command: server.command, args: server.args })
  const http = 'url' in dest
  check(http === 'url' in server)
  const names = new Set<string>()
  for (const row of e.secrets) {
    const name = row.key.toLowerCase()
    check(!names.has(name) && !['constructor', 'prototype', '__proto__'].includes(name))
    names.add(name)
    check((http ? /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/ : /^[A-Za-z_][A-Za-z0-9_]*$/).test(row.key))
    if ('keep' in row) check(!e.location && keys.some((k) => k.configured && k.key === row.key))
    else if (http) check(!/[\r\n]/.test(row.value))
  }
  const config = {
    name: e.newName,
    ...dest,
    ...(http ? { transport: 'http', headers: e.secrets } : { env: e.secrets }),
  }
  await callOrca(conn, 'mcpServers.update', { id, version: e.version, config }, z.unknown(), { timeoutMs: 60000 })
  return mcpPage(conn)
}
