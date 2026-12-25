import { ChangeChatPermission, LaunchPermission, PermissionMode, type ChatPermissions } from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'
import { OrcaStatusShape } from './version.js'

const shared = z.object({ settings: z.object({ nativeChatPermissionMode: PermissionMode.optional() }) })
const launch = z.object({
  settings: z.object({
    agentPermission: z
      .object({ default: LaunchPermission, overrides: z.record(z.string(), LaunchPermission) })
      .optional(),
  }),
})

export async function chatPermissions(conn: OrcaConnection): Promise<ChatPermissions> {
  const status = await callOrca(conn, 'status.get', undefined, OrcaStatusShape)
  if (!status.capabilities?.includes(orca.AGENT_SESSION_PERMISSION_OWN_RUNTIME_CAPABILITY)) {
    const mode = (await callOrca(conn, 'settings.get', undefined, shared)).settings.nativeChatPermissionMode
    return mode ? { kind: 'legacy', mode } : { kind: 'unavailable' }
  }
  const permissions = (await callOrca(conn, 'settings.getAgentLaunch', undefined, launch)).settings.agentPermission
  if (!permissions) return { kind: 'unavailable' }
  const settings = { agentPermissionDefault: permissions.default, agentPermissionOverrides: permissions.overrides }
  return {
    kind: 'agents',
    rows: orca.PERMISSION_CHOICE_AGENTS.flatMap((agent) => {
      const value = orca.resolveNewChatPermissionForSettings(agent, settings)
      return value
        ? [
            {
              agent,
              name: orca.TUI_AGENT_DISPLAY_NAMES[agent] ?? agent,
              choice: LaunchPermission.parse(value.choice),
              fellBackFrom: PermissionMode.nullable().parse(value.fellBackFrom),
            },
          ]
        : []
    }),
  }
}

export async function changeChatPermission(
  conn: OrcaConnection,
  input: ChangeChatPermission,
): Promise<ChatPermissions> {
  const edit = ChangeChatPermission.parse(input)
  // 최신 기기에 이전 공통 모드를 쓰면 터미널의 기본 권한까지 바뀐다.
  const current = await chatPermissions(conn)
  if (current.kind !== 'legacy' || current.mode !== edit.before) throw new Error('새 채팅 권한을 다시 불러오세요.')
  await callOrca(conn, 'settings.update', { nativeChatPermissionMode: edit.mode }, shared)
  const next = await chatPermissions(conn)
  if (next.kind !== 'legacy' || next.mode !== edit.mode) throw new Error('기기에서 변경 결과를 확인하지 못했습니다.')
  return next
}
