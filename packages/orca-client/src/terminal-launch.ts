import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const required = ['agent.launch.v2', 'agent.launch.surface.v1', 'agent.launch.prompt-carry.v1']

// Older hosts ignore surface or drop the draft. Arbitrary shell input is not used as a substitute.
export function terminalLaunchSupport(capabilities: readonly string[] = []) {
  if (!required.every((c) => capabilities.includes(c))) return
  return capabilities.includes('agent.launch.draft-prompt.v1') ? ('draft-and-submit' as const) : ('submit' as const)
}

const launchResult = z.object({
  worktreeId: z.string(),
  outcome: z.object({ kind: z.literal('terminal'), handle: z.string().min(1) }),
  warning: z.string().optional(),
  prompt: z
    .object({
      delivery: z.enum(['submit', 'draft']),
      outcome: z.enum(['handed-to-terminal', 'not-delivered', 'unconfirmed']),
    })
    .optional(),
})

export async function launchTerminalAgent(
  conn: OrcaConnection,
  capabilities: readonly string[],
  input: {
    worktreeId: string
    agent: 'claude' | 'codex' | 'gemini'
    text: string
    model?: string | undefined
    effort?: string | undefined
  },
) {
  const { agent, worktreeId, text, model, effort } = input
  const support = terminalLaunchSupport(capabilities)
  const delivery = agent === 'claude' ? 'draft' : 'submit'
  if (!support || (delivery === 'draft' && support !== 'draft-and-submit'))
    throw new Error('Work cannot be handed off to a terminal on this device.')
  const result = await callOrca(
    conn,
    'agent.launch',
    {
      agent,
      surface: 'terminal',
      target: { kind: 'existing', worktree: 'id:' + worktreeId },
      prompt: { text, delivery },
      ...(model ? { sessionOptions: { model, ...(effort ? { effort } : {}) } } : {}),
    },
    launchResult,
    { timeoutMs: 120000, capabilities: ['agent.launch.v2', 'agent.launch.prompt-unconfirmed.v1'] },
  )
  if (result.worktreeId !== worktreeId) throw new Error('The terminal belongs to a different worktree.')
  return {
    terminalId: result.outcome.handle,
    delivered: result.prompt?.delivery === delivery && result.prompt.outcome === 'handed-to-terminal',
    ...(result.warning ? { warning: result.warning } : {}),
  }
}
