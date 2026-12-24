import { createHmac, randomBytes } from 'node:crypto'
import { LaunchPermission, LaunchAgent, LaunchDetailEdit, type LaunchDetails } from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const strings = z.record(z.string(), z.string())
const response = z.object({
  settings: z.object({
    agentCmdOverrides: strings.optional(),
    agentChoices: z.object({ userArgs: strings.optional() }).optional(),
    environmentNames: z.record(z.string(), z.array(z.string())).optional(),
    agentPermission: z
      .object({ default: LaunchPermission, overrides: z.record(z.string(), LaunchPermission) })
      .optional(),
  }),
})
const key = randomBytes(32)
export function launchDetails(input: unknown, id: string): LaunchDetails {
  const agent = LaunchAgent.parse(id)
  if (!Object.hasOwn(orca.TUI_AGENT_DISPLAY_NAMES, agent)) throw new Error('지원하지 않는 에이전트입니다.')
  const { settings: s } = response.parse(input)
  const command = s.agentCmdOverrides?.[agent] ?? ''
  const args = s.agentChoices?.userArgs?.[agent] ?? ''
  const variables = s.environmentNames?.[agent]?.slice().sort() ?? []
  const permission = s.agentPermission
  // 명령과 인수 원문은 기기에만 두고, 읽은 뒤 다른 화면이 바꾼 설정은 덮어쓰지 않는다.
  const revision = createHmac('sha256', key)
    .update(JSON.stringify([agent, command, args, variables, permission]))
    .digest('hex')
  return {
    agent,
    revision,
    ...(permission
      ? {
          permissions: {
            base: permission.default,
            override: permission.overrides[agent] ?? 'default',
            supported: orca.agentPermissionChoices(agent).map((v) => LaunchPermission.parse(v)),
          },
        }
      : {}),
    ...(s.agentCmdOverrides ? { command: !!command } : {}),
    ...(s.agentChoices?.userArgs ? { arguments: !!args } : {}),
    ...(s.environmentNames ? { variables } : {}),
  }
}
export function detailMutation(current: LaunchDetails, input: LaunchDetailEdit) {
  const edit = LaunchDetailEdit.parse(input)
  const { agent } = edit
  if (agent !== current.agent || edit.revision !== current.revision) throw new Error('실행 설정을 다시 불러오세요.')
  switch (edit.kind) {
    case 'defaultPermission':
      if (current.permissions) return { type: 'permission', choice: edit.choice }
      break
    case 'agentPermission':
      if (current.permissions && (edit.choice === 'default' || current.permissions.supported.includes(edit.choice)))
        return { type: 'permission', agent, choice: edit.choice }
      break
    case 'command':
      if (current.command !== undefined) return { type: 'command', agent, value: edit.value.trim() }
      break
    case 'arguments':
      if (current.arguments !== undefined) return { type: 'launch-choices', agent, userArgs: edit.value.trim() }
      break
    case 'setVariable':
      if (current.variables) return { type: 'environment-set', agent, name: edit.name, value: edit.value }
      break
    case 'removeVariable':
      if (current.variables?.includes(edit.name)) return { type: 'environment-remove', agent, name: edit.name }
      break
  }
  throw new Error('이 에이전트에서 지원하지 않는 설정입니다.')
}
export async function details(conn: OrcaConnection, agent: string) {
  return launchDetails(await callOrca(conn, 'settings.getAgentLaunch', undefined, response), agent)
}
export async function changeDetails(conn: OrcaConnection, edit: LaunchDetailEdit) {
  const request = detailMutation(await details(conn, edit.agent), edit)
  const saved = await callOrca(conn, 'settings.mutateAgentLaunch', request, response)
  const next = launchDetails(saved, edit.agent)
  const matches = () => {
    switch (edit.kind) {
      case 'defaultPermission':
        return next.permissions?.base === edit.choice
      case 'agentPermission':
        return next.permissions?.override === edit.choice
      case 'command':
        return (saved.settings.agentCmdOverrides?.[edit.agent] ?? '') === edit.value.trim()
      case 'arguments':
        return (
          next.arguments !== undefined &&
          (saved.settings.agentChoices?.userArgs?.[edit.agent] ?? '').trim() === edit.value.trim()
        )
      case 'setVariable':
        return next.variables?.includes(edit.name)
      case 'removeVariable':
        return next.variables && !next.variables.includes(edit.name)
    }
  }
  if (!matches()) throw new Error('기기에서 변경 결과를 확인할 수 없습니다.')
  return next
}
