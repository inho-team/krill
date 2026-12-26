import { manageMcp } from './mcp-management.js'
import { pluginPage, changePlugin } from './plugin-settings.js'
import { automationPage, changeAutomation } from './automation-settings.js'
import { sshPage, changeSsh } from './ssh-settings.js'
import { taskScope, saveTaskScope } from './task-scope.js'
import * as z from 'zod'
import { providerPage, changeProvider } from './provider-preferences.js'
import { mcpPage, changeMcpScope } from './mcp-scope.js'
import { ToolChange, type ToolData, type ToolPage } from '@pitter/protocol'
import { callOrca, type OrcaConnection } from './rpc.js'

const str = z.string(),
  bool = z.boolean()
const named = { id: str, name: str }
type Service = Extract<ToolData, { page: 'integrations' }>['items'][number]
async function service(conn: OrcaConnection, id: 'linear' | 'jira' | 'bitbucket'): Promise<Service> {
  const basic = {
    id,
    name: { linear: 'Linear', jira: 'Jira', bitbucket: 'Bitbucket' }[id],
    choices: [],
    selected: null,
  }
  try {
    if (id === 'bitbucket') {
      const { configured } = await callOrca(conn, 'bitbucket.status', undefined, z.object({ configured: bool }))
      return { ...basic, state: configured ? 'configured' : 'unconfigured' }
    }
    const shape = { connected: bool, credentialError: str.optional() }
    if (id === 'linear') {
      const d = await callOrca(
        conn,
        'linear.status',
        undefined,
        z.object({
          ...shape,
          workspaces: z.array(z.object({ id: str, organizationName: str })).optional(),
          selectedWorkspaceId: str.nullish(),
          activeWorkspaceId: str.nullish(),
        }),
      )
      return {
        ...basic,
        state: d.credentialError ? 'credentialError' : d.connected ? 'configured' : 'unconfigured',
        selected: d.selectedWorkspaceId ?? d.activeWorkspaceId ?? null,
        choices: (d.workspaces ?? []).map((w) => ({ id: w.id, name: w.organizationName })),
      }
    }
    const d = await callOrca(
      conn,
      'jira.readStatus',
      undefined,
      z.object({
        ...shape,
        sites: z.array(z.object({ id: str, siteUrl: str })).optional(),
        selectedSiteId: str.nullish(),
        activeSiteId: str.nullish(),
      }),
    )
    return {
      ...basic,
      state: d.credentialError ? 'credentialError' : d.connected ? 'configured' : 'unconfigured',
      selected: d.selectedSiteId ?? d.activeSiteId ?? null,
      choices: (d.sites ?? []).map((s) => ({ id: s.id, name: new URL(s.siteUrl).hostname })),
    }
  } catch {
    return { ...basic, state: 'unavailable' }
  }
}
async function get(conn: OrcaConnection, page: ToolPage): Promise<ToolData> {
  switch (page) {
    case 'taskRepos':
    case 'taskTeams':
      return taskScope(conn, page)
    case 'providers':
      return providerPage(conn)
    case 'integrations':
      return {
        page,
        items: await Promise.all([service(conn, 'linear'), service(conn, 'jira'), service(conn, 'bitbucket')]),
      }
    case 'permissions': {
      const d = await callOrca(
        conn,
        'computer.permissionsStatus',
        {},
        z.object({
          sessionLocked: bool.optional(),
          permissions: z.array(
            z.object({
              id: z.enum(['accessibility', 'screenshots']),
              status: z.enum(['granted', 'not-granted', 'unsupported']),
            }),
          ),
        }),
      )
      return {
        page,
        items: d.permissions.map((p) => ({
          id: p.id,
          name: p.id,
          state: d.sessionLocked
            ? 'locked'
            : p.status === 'granted'
              ? 'ready'
              : p.status === 'unsupported'
                ? 'unsupported'
                : 'missing',
        })),
      }
    }
    case 'emulator': {
      const test = z.object({ ok: bool })
      const d = await callOrca(
        conn,
        'emulator.availability',
        {},
        z.object({
          platform: str,
          simctl: test,
          serveSim: test,
          android: z.object({ sdkFound: bool }),
          devices: z.array(z.object({ name: str, runtime: str, isAvailable: bool })),
        }),
      )
      return {
        page,
        items: [
          {
            id: 'ios',
            name: 'simctl',
            state: d.platform !== 'darwin' ? 'unsupported' : d.simctl.ok ? 'ready' : 'missing',
          },
          {
            id: 'serve',
            name: 'serve-sim',
            state: d.platform !== 'darwin' ? 'unsupported' : d.serveSim.ok ? 'ready' : 'missing',
          },
          { id: 'android', name: 'Android SDK', state: d.android.sdkFound ? 'ready' : 'missing' },
          ...d.devices.map((v, i) => ({
            id: 'device' + i,
            name: v.name + ' · ' + v.runtime,
            state: v.isAvailable ? ('ready' as const) : ('missing' as const),
          })),
        ],
      }
    }
    case 'links': {
      const d = await callOrca(
        conn,
        'bots.share.status',
        {},
        z.object({
          status: z.literal('ok'),
          value: z.array(z.object({ ...named, displayName: str.optional(), createdAt: str })),
        }),
      )
      return { page, items: d.value.map((v) => ({ id: v.id, name: v.displayName ?? v.name, createdAt: v.createdAt })) }
    }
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
    case 'plugins':
      return pluginPage(conn)
    case 'ssh':
      return sshPage(conn)
    case 'automations':
      return automationPage(conn)
    case 'account': {
      return accountStatus(conn)
    }
    case 'mcp':
      return mcpPage(conn)
  }
}
async function accountStatus(conn: OrcaConnection): Promise<ToolData> {
  const page = 'account'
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
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('This item cannot be changed. Reload the device settings.')
}
async function change(conn: OrcaConnection, input: ToolChange): Promise<ToolData> {
  const edit = ToolChange.parse(input)
  switch (edit.kind) {
    case 'plugin':
    case 'pluginSystem':
    case 'pluginDev':
    case 'pluginInstall':
    case 'pluginRefresh':
    case 'pluginAction':
    case 'pluginCancel':
    case 'pluginApprove':
    case 'pluginCatalogAdd':
    case 'pluginCatalogRemove':
      return changePlugin(conn, edit)
    case 'schedule':
    case 'scheduleNew':
    case 'scheduleCreate':
    case 'scheduleUpdate':
    case 'scheduleRuns':
    case 'scheduleDelete':
      return changeAutomation(conn, edit)
    default:
      return changeDevice(conn, edit)
  }
}
async function changeDevice(
  conn: OrcaConnection,
  edit: Extract<
    ToolChange,
    {
      kind:
        | 'taskSelection'
        | 'pauseProvider'
        | 'moveProvider'
        | 'selectService'
        | 'stopLink'
        | 'create'
        | 'remove'
        | 'sshInspect'
        | 'sshState'
        | 'sshAdd'
        | 'sshUpdate'
        | 'sshRemove'
        | 'connect'
        | 'organization'
        | 'mcpManage'
        | 'workspace'
        | 'shared'
        | 'agent'
    }
  >,
): Promise<ToolData> {
  switch (edit.kind) {
    case 'taskSelection':
      return saveTaskScope(conn, edit)
    case 'pauseProvider':
    case 'moveProvider':
      return changeProvider(conn, edit)
    case 'selectService': {
      const s = await service(conn, edit.service)
      check(s.state === 'configured' && s.selected !== edit.id && s.choices.some((c) => c.id === edit.id))
      if (edit.service === 'linear')
        await callOrca(conn, 'linear.selectWorkspace', { workspaceId: edit.id }, z.unknown())
      else await callOrca(conn, 'jira.selectSite', { siteId: edit.id }, z.unknown())
      return get(conn, 'integrations')
    }
    case 'stopLink': {
      const d = await get(conn, 'links')
      check(d.page === 'links' && d.items.some((i) => i.id === edit.id && i.createdAt === edit.createdAt))
      await callOrca(
        conn,
        'bots.share.stop',
        { shareId: edit.id },
        z.object({ status: z.literal('ok'), value: z.literal(true) }),
      )
      return get(conn, 'links')
    }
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
    default:
      return changeConnection(conn, edit)
  }
}
async function changeConnection(
  conn: OrcaConnection,
  edit: Extract<
    ToolChange,
    {
      kind:
        | 'sshInspect'
        | 'sshState'
        | 'sshAdd'
        | 'sshUpdate'
        | 'sshRemove'
        | 'connect'
        | 'organization'
        | 'mcpManage'
        | 'workspace'
        | 'shared'
        | 'agent'
    }
  >,
): Promise<ToolData> {
  switch (edit.kind) {
    case 'sshInspect':
    case 'sshState':
    case 'sshAdd':
    case 'sshUpdate':
    case 'sshRemove':
      return changeSsh(conn, edit)
    case 'connect': {
      const data = await get(conn, 'ssh')
      check(
        data.page === 'ssh' &&
          data.items.some((s) => s.id === edit.id && !s.connected && s.generation === edit.generation),
      )
      await callOrca(conn, 'ssh.connect', { targetId: edit.id, automatic: false }, z.unknown())
      return get(conn, 'ssh')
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
    default:
      return changeMcp(conn, edit)
  }
}
async function changeMcp(
  conn: OrcaConnection,
  edit: Extract<ToolChange, { kind: 'mcpManage' | 'workspace' | 'shared' | 'agent' }>,
): Promise<ToolData> {
  switch (edit.kind) {
    case 'mcpManage':
      return manageMcp(conn, edit.action)
    case 'workspace':
      return changeMcpScope(conn, edit.id, edit.target, edit.enabled)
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
