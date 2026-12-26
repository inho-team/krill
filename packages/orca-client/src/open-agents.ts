import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

/** One agent open on the device. Covers both chat and terminal agents. */
export type OpenAgent = {
  /** null for terminal agents that orca has not named yet. */
  sessionId: string | null
  kind: 'chat' | 'terminal'
  agent: string | null
  status: 'working' | 'attention' | 'idle'
  paneKey?: string
  worktreeId: string
  workspace: string
  repo: string | null
  title: string | null
  /** The last answer, as truncated by orca. */
  lastMessage: string | null
  updatedAt: number
}

const AgentListShape = z
  .object({
    agents: z.array(
      z
        .object({
          orcaSessionId: z.string().nullable(),
          kind: z.enum(['chat', 'terminal']),
          agent: z.string().nullable(),
          state: z.enum(['working', 'blocked', 'waiting', 'done']),
          paneKey: z.string().optional(),
          worktreeId: z.string(),
          workspace: z.string(),
          repo: z.string().optional(),
          title: z.string().nullable(),
          lastAssistantMessage: z.string().nullable(),
          updatedAt: z.number(),
        })
        .passthrough(),
    ),
    truncated: z.boolean(),
  })
  .passthrough()

// blocked and waiting both need a person. done means the turn ended and it is still open, not that the work succeeded.
const STATUS = { working: 'working', blocked: 'attention', waiting: 'attention', done: 'idle' } as const

export function parseOpenAgents(result: unknown): { agents: OpenAgent[]; truncated: boolean } {
  const { agents, truncated } = expectShape('agent.list', result, AgentListShape)
  return {
    truncated,
    agents: agents.map((a) => ({
      sessionId: a.orcaSessionId,
      kind: a.kind,
      agent: a.agent,
      status: STATUS[a.state],
      ...(a.kind === 'terminal' && a.paneKey ? { paneKey: a.paneKey } : {}),
      worktreeId: a.worktreeId,
      workspace: a.workspace,
      repo: a.repo ?? null,
      title: a.title,
      lastMessage: a.lastAssistantMessage,
      updatedAt: a.updatedAt,
    })),
  }
}

export async function listOpenAgents(conn: OrcaConnection) {
  return parseOpenAgents(await callOrca(conn, 'agent.list', {}, z.unknown()))
}

export const parseAgentRoot = (result: unknown): string =>
  expectShape('agent.show', result, z.object({ orcaSessionId: z.string() }).passthrough()).orcaSessionId

/** Number of places where the conversation is open. */
export const parseAgentPlaces = (result: unknown): number =>
  expectShape('agent.show', result, z.object({ places: z.array(z.unknown()) }).passthrough()).places.length

/** Asks about one conversation directly, without the list, and counts where it is open. 0 for an unknown conversation. */
export async function agentPlaces(conn: OrcaConnection, id: string): Promise<number> {
  try {
    return parseAgentPlaces(await callOrca(conn, 'agent.show', { id }, z.unknown()))
  } catch (e) {
    if (e instanceof OrcaRpcError && e.code === 'agent_unknown') return 0
    throw e
  }
}

/** Conversation ID shown in agent.list. A chat that was cleared with /clear appears under its first ID, not its current session ID. */
export async function agentRoot(conn: OrcaConnection, id: string): Promise<string> {
  return parseAgentRoot(await callOrca(conn, 'agent.show', { id }, z.unknown()))
}
