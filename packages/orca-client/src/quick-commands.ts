import { isDeepStrictEqual } from 'node:util'
import { QuickChange, QuickCommand, type QuickLibrary } from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'
import { orcaProjectPreferences } from './project-preferences.js'

const common = {
  id: z.string(),
  label: z.string(),
  scope: z
    .union([
      z.strictObject({ type: z.literal('global') }),
      z.strictObject({ type: z.literal('repo'), repoId: z.string() }),
    ])
    .optional(),
}
const item = z.union([
  z.strictObject({
    ...common,
    action: z.literal('terminal-command').optional(),
    command: z.string(),
    appendEnter: z.boolean(),
  }),
  z.strictObject({ ...common, action: z.literal('agent-prompt'), agent: z.string(), prompt: z.string() }),
])
const result = z.object({ terminalQuickCommands: z.array(item) })
function library(data: z.infer<typeof result>): QuickLibrary {
  const items = data.terminalQuickCommands.map((r) => {
    const shared = { id: r.id, label: r.label, projectId: r.scope?.type === 'repo' ? r.scope.repoId : null }
    return QuickCommand.parse(
      r.action === 'agent-prompt'
        ? { ...shared, kind: 'agent', agent: r.agent, text: r.prompt }
        : { ...shared, kind: 'terminal', text: r.command, enter: r.appendEnter },
    )
  })
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('빠른 명령 ID가 중복됩니다.')
  return {
    items,
    agents: Object.entries(orca.TUI_AGENT_DISPLAY_NAMES)
      .filter(([id]) => orca.supportsTerminalAgentQuickCommand(id))
      .map(([id, name]) => ({ id, name })),
  }
}
const opts = { capabilities: orca.TERMINAL_QUICK_COMMAND_RUNTIME_CAPABILITIES }
async function get(conn: OrcaConnection) {
  return library(await callOrca(conn, 'settings.getTerminalQuickCommands', undefined, result, opts))
}
export const orcaQuickCommands = {
  get,
  async change(conn: OrcaConnection, input: QuickChange) {
    const { before, next } = QuickChange.parse(input)
    const id = next?.id ?? before!.id
    const current = await get(conn)
    if (!isDeepStrictEqual(current.items.find((i) => i.id === id) ?? null, before))
      throw new Error('기기에서 명령이 변경되었습니다. 다시 불러오세요.')
    if (next?.kind === 'agent' && !current.agents.some((a) => a.id === next.agent))
      throw new Error('이 에이전트는 빠른 명령을 지원하지 않습니다.')
    if (next?.projectId && !(await orcaProjectPreferences.list(conn)).some((p) => p.id === next.projectId))
      throw new Error('선택한 프로젝트를 사용할 수 없습니다.')
    const scope = next?.projectId ? { type: 'repo', repoId: next.projectId } : { type: 'global' }
    const mutation = next
      ? {
          type: 'upsert',
          command: {
            id,
            label: next.label.trim(),
            scope,
            ...(next.kind === 'terminal'
              ? { action: 'terminal-command', command: next.text.trimEnd(), appendEnter: next.enter }
              : { action: 'agent-prompt', prompt: next.text.trimEnd(), agent: next.agent }),
          },
        }
      : { type: 'delete', id }
    const updated = library(await callOrca(conn, 'settings.updateTerminalQuickCommands', { mutation }, result, opts))
    const expected = next && { ...next, label: next.label.trim(), text: next.text.trimEnd() }
    if (!isDeepStrictEqual(updated.items.find((i) => i.id === id) ?? null, expected))
      throw new Error('기기에서 빠른 명령의 변경 결과를 확인하지 못했습니다.')
    return updated
  },
}
