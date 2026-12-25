import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

/** 기기에 열려 있는 에이전트 하나. 채팅형과 터미널형을 함께 담는다. */
export type OpenAgent = {
  /** orca가 아직 이름을 주지 않은 터미널형은 null. */
  sessionId: string | null
  kind: 'chat' | 'terminal'
  agent: string | null
  status: 'working' | 'attention' | 'idle'
  paneKey?: string
  worktreeId: string
  workspace: string
  repo: string | null
  title: string | null
  /** orca가 잘라서 준 마지막 답변. */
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

// blocked와 waiting은 둘 다 사람이 필요하다. done은 차례를 마치고 열려 있는 것이지 작업 성공이 아니다.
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

/** 그 대화가 열려 있는 곳의 수. */
export const parseAgentPlaces = (result: unknown): number =>
  expectShape('agent.show', result, z.object({ places: z.array(z.unknown()) }).passthrough()).places.length

/** 목록을 거치지 않고 대화 하나를 직접 물어 열려 있는 곳의 수를 센다. 모르는 대화는 0. */
export async function agentPlaces(conn: OrcaConnection, id: string): Promise<number> {
  try {
    return parseAgentPlaces(await callOrca(conn, 'agent.show', { id }, z.unknown()))
  } catch (e) {
    if (e instanceof OrcaRpcError && e.code === 'agent_unknown') return 0
    throw e
  }
}

/** agent.list에 나오는 대화 ID. /clear한 채팅은 지금 세션 ID와 달리 첫 ID로 나온다. */
export async function agentRoot(conn: OrcaConnection, id: string): Promise<string> {
  return parseAgentRoot(await callOrca(conn, 'agent.show', { id }, z.unknown()))
}
