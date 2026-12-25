import { mcpCatalog } from '@pitter/orca-client/mcp-catalog'
import type { McpOperation, ToolData } from '@pitter/protocol'
type Page = Extract<ToolData, { page: 'mcp' }>
export function mockMcp(page: Page, e: McpOperation): Page {
  const projects = [
    { id: 'demo', name: 'Demo' },
    { id: 'folder:docs', name: 'Design' },
  ]
  if (e.op === 'catalog') return { ...page, catalogProjects: projects }
  if (e.op === 'catalogAdd') {
    const entry = mcpCatalog.find((i) => i.id === e.entry)!
    page.items.push({
      id: crypto.randomUUID(),
      name: e.name,
      catalogId: entry.id,
      transport: 'http',
      agentsOff: [],
      scope: {
        later: !e.workspace,
        projects: projects.map((p) => ({ ...p, enabled: !e.workspace || p.id === e.workspace })),
      },
      locked: false,
      sharedProcess: false,
      signIn: entry.signIn === 'browser' ? { state: 'signed-out' } : undefined,
    })
    return page
  }
  if (e.op === 'discover')
    return {
      ...page,
      found: [
        {
          key: 'notes',
          name: 'Notes',
          transport: 'http',
          agents: ['claude', 'cursor'],
          removesFrom: ['claude'],
          projectNames: ['Demo'],
          movable: true,
        },
        {
          key: 'team',
          name: 'Shared',
          transport: 'command',
          agents: ['codex'],
          projectNames: ['Design'],
          movable: false,
        },
      ],
    }
  if (e.op === 'move' || e.op === 'copy')
    return mockMcp(page, { op: 'add', source: 'mock', preview: [e.entry], workspace: 'demo' })
  if (e.op === 'sessions') return { ...page, sessions: { count: 3, restartable: 2, busy: 1 } }
  if (e.op === 'restart') return { ...page, restarted: { restarted: 2, skipped: 1 } }
  if (e.op === 'check') return { ...page, health: 'clear' }
  const changeServer = (): Page => {
    if (e.op === 'preview') {
      const servers: NonNullable<Page['preview']>['servers'] = e.source.startsWith('{')
        ? Object.entries(JSON.parse(e.source).mcpServers as Record<string, { url?: string }>).map(([name, c]) => ({
            name,
            transport: c.url ? 'http' : 'command',
          }))
        : [{ name: 'custom', transport: e.source.startsWith('http') ? 'http' : 'command' }]
      return { ...page, preview: { projects, servers } }
    }
    if (e.op === 'add') {
      for (const server of e.preview)
        page.items.push({
          id: crypto.randomUUID(),
          name: e.name ?? server.name,
          transport: server.transport,
          agentsOff: [],
          scope: {
            later: !e.workspace,
            projects: projects.map((p) => ({ ...p, enabled: !e.workspace || p.id === e.workspace })),
          },
          locked: false,
          sharedProcess: false,
          signIn: server.transport === 'http' ? { state: 'signed-out' } : undefined,
        })
    }
    if (e.op === 'files')
      page.allowed = e.allowed ? [...page.allowed, e.agent] : page.allowed.filter((a) => a !== e.agent)
    if (e.op === 'details')
      return { ...page, details: { version: 'a'.repeat(64), keys: [{ key: 'API_KEY', configured: true }] } }
    if (e.op === 'login')
      return {
        ...page,
        login: {
          ...(e.routed ? { routed: true } : {}),
          token: e.id,
          authorizationUrl: 'https://example.org/login?state=demo',
          redirectUri: 'http://127.0.0.1:5555/callback',
          expiresAt: Date.now() + 60000,
        },
      }
    if (e.op === 'finish' || e.op === 'waitLogin') {
      const item = page.items.find((i) => i.id === e.token)!
      item.signIn = { state: 'signed-in' }
    }
    if (e.op === 'logout') page.items.find((i) => i.id === e.id)!.signIn = { state: 'signed-out' }
    if (e.op === 'update') page.items.find((i) => i.id === e.id)!.name = e.newName
    if (e.op === 'remove') page.items = page.items.filter((i) => i.id !== e.id)
    return page
  }
  return changeServer()
}
