import * as z from 'zod'
import { McpAgent, ToolChange, type ToolData, type ToolPage } from '@pitter/protocol'
import { callOrca, type OrcaConnection } from './rpc.js'

const str = z.string(),
  bool = z.boolean(),
  num = z.number()
const named = { id: str, name: str }
const schedules = z.object({
  automations: z.array(
    z.object({ ...named, enabled: bool, updatedAt: num, nextRunAt: num.nullable(), agentId: str, timezone: str }),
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
async function readSchedules(conn: OrcaConnection) {
  const data = await callOrca(conn, 'automation.list', {}, schedules)
  const owners = new Map(data.items?.map((i) => [i.automationId, i.selector]))
  return {
    owners,
    items: data.automations.map((a) => ({ ...a, locked: !owners.has(a.id) || owners.get(a.id)?.kind === 'orphan' })),
  }
}
async function get(conn: OrcaConnection, page: ToolPage): Promise<ToolData> {
  switch (page) {
    case 'profiles': {
      const { profiles } = await callOrca(
        conn,
        'browser.profileList',
        undefined,
        z.object({
          profiles: z.array(
            z.object({
              id: str,
              label: str,
              scope: z.enum(['isolated', 'default', 'imported']),
              owner: z.unknown().optional(),
            }),
          ),
        }),
      )
      return { page, items: profiles.map((p) => ({ id: p.id, name: p.label, scope: p.scope, managed: !!p.owner })) }
    }
    case 'plugins': {
      const plugins = await callOrca(
        conn,
        'plugins.list',
        undefined,
        z.array(
          z.object({
            pluginKey: str,
            name: str,
            version: str,
            publisher: str,
            status: str,
            needsReconsent: bool,
            requiredByTeam: bool.optional(),
            blockedByKillList: z.unknown().optional(),
          }),
        ),
      )
      return {
        page,
        items: plugins.map((p) => ({
          id: p.pluginKey,
          name: p.name,
          publisher: p.publisher,
          status: p.status,
          version: p.version,
          locked: !!(
            p.needsReconsent ||
            p.requiredByTeam ||
            p.blockedByKillList ||
            !['running', 'idle', 'disabled', 'errored'].includes(p.status)
          ),
        })),
      }
    }
    case 'ssh': {
      const { targets } = await callOrca(
        conn,
        'ssh.listTargetSummaries',
        undefined,
        z.object({ targets: z.array(z.object({ id: str, label: str, generation: num, connected: bool })) }),
      )
      return { page, items: targets.map(({ label, ...r }) => ({ ...r, name: label })) }
    }
    case 'automations':
      return { page, items: (await readSchedules(conn)).items }
    case 'account': {
      const a = await callOrca(
        conn,
        'orcaAccount.status',
        undefined,
        z.object({
          state: str,
          orgId: str.optional(),
          organizations: z.array(z.object({ orgId: str, name: str })).optional(),
          storage: z.object({ kind: str }),
        }),
      )
      return {
        page,
        state: a.state,
        storage: a.storage.kind,
        current: a.orgId ?? null,
        items: (a.organizations ?? []).map((o) => ({ id: o.orgId, name: o.name })),
      }
    }
    case 'mcp': {
      const { servers, agentFiles } = await callOrca(
        conn,
        'mcpServers.list',
        {},
        z.object({
          servers: z.array(
            z.object({
              ...named,
              transport: z.enum(['http', 'command']),
              agentsOff: z.array(str),
              sharedProcess: bool,
              keyMissing: bool.optional(),
              plugin: z.unknown().optional(),
            }),
          ),
          agentFiles: z.record(str, bool),
        }),
      )
      return {
        page,
        items: servers.map(({ plugin, keyMissing, ...s }) => ({ ...s, locked: !!(plugin || keyMissing) })),
        allowed: McpAgent.options.filter(
          (a) => !['grok', 'cursor', 'droid', 'antigravity'].includes(a) || agentFiles[a] === true,
        ),
      }
    }
  }
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('변경할 수 없는 항목입니다. 기기 설정을 다시 불러오세요.')
}
async function change(conn: OrcaConnection, input: ToolChange): Promise<ToolData> {
  const edit = ToolChange.parse(input)
  switch (edit.kind) {
    case 'create': {
      await callOrca(
        conn,
        'browser.profileCreate',
        { label: edit.label, scope: 'isolated' },
        z.object({ profile: z.object({ id: str }) }),
      )
      return get(conn, 'profiles')
    }
    case 'remove': {
      const data = await get(conn, 'profiles')
      check(
        data.page === 'profiles' &&
          data.items.some((p) => p.id === edit.id && p.scope === 'isolated' && !p.managed && p.name === edit.label),
      )
      await callOrca(
        conn,
        'browser.profileDelete',
        { profileId: edit.id },
        z.object({ deleted: z.literal(true), profileId: z.literal(edit.id) }),
      )
      return get(conn, 'profiles')
    }
    case 'plugin': {
      const data = await get(conn, 'plugins')
      check(
        data.page === 'plugins' &&
          data.items.some(
            (p) =>
              p.id === edit.id && !p.locked && p.version === edit.version && (p.status === 'disabled') === edit.enabled,
          ),
      )
      await callOrca(conn, 'plugins.setEnabled', { pluginKey: edit.id, enabled: edit.enabled }, z.unknown())
      return get(conn, 'plugins')
    }
    case 'connect': {
      const data = await get(conn, 'ssh')
      check(
        data.page === 'ssh' &&
          data.items.some((s) => s.id === edit.id && !s.connected && s.generation === edit.generation),
      )
      await callOrca(conn, 'ssh.connect', { targetId: edit.id, automatic: false }, z.unknown())
      return get(conn, 'ssh')
    }
    case 'schedule': {
      const { items, owners } = await readSchedules(conn)
      check(
        items.some(
          (a) => a.id === edit.id && !a.locked && a.updatedAt === edit.updatedAt && a.enabled !== edit.enabled,
        ),
      )
      await callOrca(
        conn,
        'automation.update',
        { id: edit.id, updates: { enabled: edit.enabled }, expectedOwner: { selector: owners.get(edit.id) } },
        z.unknown(),
      )
      return get(conn, 'automations')
    }
    case 'organization': {
      const data = await get(conn, 'account')
      check(
        data.page === 'account' &&
          data.state === 'signed-in' &&
          data.items.some((o) => o.id === edit.id && data.current !== edit.id),
      )
      await callOrca(conn, 'orcaAccount.selectOrg', { orgId: edit.id }, z.unknown())
      return get(conn, 'account')
    }
    case 'shared':
    case 'agent': {
      const data = await get(conn, 'mcp')
      check(data.page === 'mcp')
      const server = data.items.find((s) => s.id === edit.id)
      check(server && !server.locked)
      if (edit.kind === 'shared') {
        check(server.transport === 'command' && server.sharedProcess !== edit.enabled)
        await callOrca(conn, 'mcpServers.setSharedProcess', { id: edit.id, enabled: edit.enabled }, z.unknown())
      } else {
        check(data.allowed.includes(edit.agent) && server.agentsOff.includes(edit.agent) === edit.enabled)
        await callOrca(
          conn,
          'mcpServers.setAgentEnabled',
          { id: edit.id, agent: edit.agent, enabled: edit.enabled },
          z.unknown(),
        )
      }
      return get(conn, 'mcp')
    }
  }
}
export const orcaDeviceTools = { get, change }
