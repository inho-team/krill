import { details, changeDetails } from './launch-details.js'
import { LaunchEdit, type LaunchState } from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'
const choices = z.object({
  model: z.string().optional(),
  options: z.object({ effort: z.string().optional() }).optional(),
})
const response = z.object({
  settings: z.object({
    defaultTuiAgent: z.string().nullable(),
    disabledTuiAgents: z.array(z.string()),
    agentChoices: z.object({ defaults: z.record(z.string(), choices) }).optional(),
  }),
})
export function launchState(input: unknown): LaunchState {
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
      }
    }),
  }
}
export function launchMutation(state: LaunchState, input: LaunchEdit) {
  const edit = LaunchEdit.parse(input)
  const agent = edit.agent
  const target = state.agents.find((a) => a.id === agent)
  if (edit.kind === 'default' && (agent === null || agent === 'blank' || target?.enabled))
    return { type: 'default', agent }
  if (!target || edit.kind === 'default') throw new Error('사용할 수 없는 에이전트입니다.')
  if (edit.kind === 'availability') return { type: 'availability', agent, enabled: edit.enabled }
  if (!state.canChoose) throw new Error('기기에서 모델 선택을 지원하지 않습니다.')
  if (edit.kind === 'effort' && agent === 'claude' && ['ultra', 'persistent'].includes(edit.effort ?? ''))
    throw new Error('지원하지 않는 추론 강도입니다.')
  return {
    type: 'launch-choices',
    agent,
    patch: edit.kind === 'model' ? { model: edit.model } : { options: { effort: edit.effort } },
  }
}
async function get(conn: OrcaConnection) {
  return launchState(await callOrca(conn, 'settings.getAgentLaunch', undefined, response))
}
export const orcaLaunchPreferences = {
  details,
  changeDetails,
  get,
  async change(conn: OrcaConnection, edit: LaunchEdit) {
    const mutation = launchMutation(await get(conn), edit)
    const next = launchState(await callOrca(conn, 'settings.mutateAgentLaunch', mutation, response))
    const row = next.agents.find((a) => a.id === edit.agent)
    if (
      edit.kind === 'default'
        ? next.defaultAgent !== edit.agent
        : edit.kind === 'availability'
          ? row?.enabled !== edit.enabled
          : edit.kind === 'model'
            ? row?.model !== edit.model
            : row?.effort !== edit.effort
    )
      throw new Error('기기에서 변경 결과를 확인하지 못했습니다.')
    return next
  },
}
