import { chatPermissions, changeChatPermission } from './chat-permissions.js'
import { modelMenu, readListing, optionPatch, type Listing } from './launch-models.js'
import { details, changeDetails } from './launch-details.js'
import { LaunchEdit, type LaunchState } from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'
const choices = z.object({
  model: z.string().optional(),
  options: z.record(z.string(), z.string()).optional(),
})
const response = z.object({
  settings: z.object({
    defaultTuiAgent: z.string().nullable(),
    disabledTuiAgents: z.array(z.string()),
    agentChoices: z.object({ defaults: z.record(z.string(), choices) }).optional(),
  }),
})
export function launchState(input: unknown, selected?: string, catalog?: Listing): LaunchState {
  const { settings: s } = response.parse(input)
  return {
    defaultAgent: s.defaultTuiAgent,
    canChoose: !!s.agentChoices,
    agents: Object.entries(orca.TUI_AGENT_DISPLAY_NAMES).map(([id, name]) => {
      const choice = s.agentChoices?.defaults[id]
      return {
        id,
        name,
        enabled: !s.disabledTuiAgents.includes(id),
        model: choice?.model ?? null,
        effort: choice?.options?.effort ?? null,
        ...(s.agentChoices
          ? { menu: modelMenu(id, choice?.model, choice?.options, id === selected ? catalog : undefined) }
          : {}),
      }
    }),
  }
}
export function launchMutation(state: LaunchState, input: LaunchEdit, catalog?: Listing) {
  const edit = LaunchEdit.parse(input)
  const agent = edit.agent
  const target = state.agents.find((a) => a.id === agent)
  if (edit.kind === 'default' && (agent === null || agent === 'blank' || target?.enabled))
    return { type: 'default', agent }
  if (!target || edit.kind === 'default') throw new Error('This agent cannot be used.')
  if (edit.kind === 'availability') return { type: 'availability', agent, enabled: edit.enabled }
  if (!state.canChoose || !target.menu) throw new Error('This agent does not support choosing a model.')
  const patch =
    edit.kind === 'model'
      ? { model: edit.model }
      : optionPatch(
          edit.agent,
          target.model,
          target.menu,
          edit.kind === 'effort' ? 'effort' : edit.key,
          edit.kind === 'effort' ? edit.effort : edit.value,
          catalog,
        )
  return { type: 'launch-choices', agent, patch }
}
async function get(conn: OrcaConnection, agent?: string, refresh = false) {
  const data = await callOrca(conn, 'settings.getAgentLaunch', undefined, response)
  return launchState(
    data,
    agent,
    agent && data.settings.agentChoices ? await readListing(conn, agent, refresh) : undefined,
  )
}
const terminalLaunch = z.object({
  outcome: z.object({ kind: z.literal('terminal'), handle: z.string().min(1) }),
  warning: z.string().optional(),
})
export async function startTerminalAgent(conn: OrcaConnection, worktreeId: string, agent: string) {
  if (!Object.hasOwn(orca.TUI_AGENT_DISPLAY_NAMES, agent)) throw new Error('Unsupported agent.')
  const result = await callOrca(
    conn,
    'agent.launch',
    { agent, target: { kind: 'existing', worktree: 'id:' + worktreeId }, surface: 'terminal' },
    terminalLaunch,
    { capabilities: ['agent.launch.v2', 'agent.launch.surface.v1'], timeoutMs: 30000 },
  )
  return { handle: result.outcome.handle, ...(result.warning ? { warning: result.warning } : {}) }
}
export const orcaLaunchPreferences = {
  chatPermissions,
  changeChatPermission,
  details,
  changeDetails,
  get,
  async change(conn: OrcaConnection, edit: LaunchEdit) {
    const agent = edit.agent ?? undefined
    const catalog =
      agent && edit.kind !== 'default' && edit.kind !== 'availability' ? await readListing(conn, agent) : undefined
    const data = await callOrca(conn, 'settings.getAgentLaunch', undefined, response)
    const mutation = launchMutation(launchState(data, agent, catalog), edit, catalog)
    const saved = await callOrca(conn, 'settings.mutateAgentLaunch', mutation, response)
    const next = launchState(saved, agent, catalog)
    const row = next.agents.find((a) => a.id === edit.agent)
    if (
      edit.kind === 'default'
        ? next.defaultAgent !== edit.agent
        : edit.kind === 'availability'
          ? row?.enabled !== edit.enabled
          : edit.kind === 'model'
            ? row?.model !== edit.model
            : edit.kind === 'option'
              ? (saved.settings.agentChoices?.defaults[edit.agent]?.options?.[edit.key] ?? null) !== edit.value
              : row?.effort !== edit.effort
    )
      throw new Error('Could not confirm the change on the device.')
    return next
  },
}
