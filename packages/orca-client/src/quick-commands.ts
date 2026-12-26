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
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('Duplicate quick command IDs.')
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
      throw new Error('The command was changed on the device. Reload it.')
    if (next?.kind === 'agent' && !current.agents.some((a) => a.id === next.agent))
      throw new Error('This agent does not support quick commands.')
    if (next?.projectId && !(await orcaProjectPreferences.list(conn)).some((p) => p.id === next.projectId))
      throw new Error('The selected project cannot be used.')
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
      throw new Error('Could not confirm the quick command change on the device.')
    return updated
  },
}
