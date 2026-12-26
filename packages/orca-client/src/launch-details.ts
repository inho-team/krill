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
  if (!Object.hasOwn(orca.TUI_AGENT_DISPLAY_NAMES, agent)) throw new Error('Unsupported agent.')
  const { settings: s } = response.parse(input)
  const command = s.agentCmdOverrides?.[agent] ?? ''
  const args = s.agentChoices?.userArgs?.[agent] ?? ''
  const variables = s.environmentNames?.[agent]?.slice().sort() ?? []
  const permission = s.agentPermission
  // The original command and arguments stay on the device, and settings another screen changed after reading are not overwritten.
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
  if (agent !== current.agent || edit.revision !== current.revision) throw new Error('Reload the launch settings.')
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
  throw new Error('This agent does not support this setting.')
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
  if (!matches()) throw new Error('Cannot confirm the change on the device.')
  return next
}
