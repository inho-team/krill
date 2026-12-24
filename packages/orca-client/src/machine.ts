import type {
  CliUpdate,
  CliUpdates,
  MachinePort,
  MachinePorts,
  MachineResources,
  RunCliUpdateResult,
  StopPortRequest,
  StopPortResult,
} from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const portBase = {
  id: z.string(),
  connectHost: z.string(),
  port: z.number(),
  pid: z.number().optional(),
  processName: z.string().optional(),
  protocol: z.enum(['http', 'https', 'unknown']),
}
const ScanShape = z
  .object({
    ports: z.array(
      z.discriminatedUnion('kind', [
        z
          .object({
            ...portBase,
            kind: z.literal('workspace'),
            owner: z.object({ worktreeId: z.string(), displayName: z.string() }).passthrough(),
            advertisedUrl: z.string().optional(),
          })
          .passthrough(),
        z.object({ ...portBase, kind: z.literal('container') }).passthrough(),
        z.object({ ...portBase, kind: z.literal('external') }).passthrough(),
      ]),
    ),
    unavailableReason: z.string().optional(),
  })
  .passthrough()
type Scanned = z.infer<typeof ScanShape>['ports'][number]

const KillShape = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }).passthrough(),
  z.object({ ok: z.literal(false), reason: z.string() }).passthrough(),
])

const use = { cpu: z.number(), memory: z.number() }
const MemoryShape = z
  .object({
    host: z
      .object({
        totalMemory: z.number(),
        usedMemory: z.number(),
        memoryUsagePercent: z.number(),
        cpuCoreCount: z.number(),
      })
      .passthrough(),
    worktrees: z.array(
      z
        .object({
          ...use,
          worktreeId: z.string(),
          worktreeName: z.string(),
          repoName: z.string(),
          sessions: z.array(z.unknown()),
          chats: z.array(z.unknown()).optional(),
        })
        .passthrough(),
    ),
    totalCpu: z.number(),
    totalMemory: z.number(),
  })
  .passthrough()

const UpdatesShape = z
  .object({
    updates: z.array(
      z
        .object({
          agent: z.string(),
          installedVersion: z.string(),
          latestVersion: z.string(),
          command: z.string(),
          message: z.string().optional(),
          runnable: z.boolean(),
        })
        .passthrough(),
    ),
  })
  .passthrough()
const RunShape = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }).passthrough(),
  z.object({ ok: z.literal(false), output: z.string() }).passthrough(),
])

/** orca가 업데이트를 확인하고 실행할 수 있다고 밝히는 capability. */
export const CLI_UPDATE_CAPABILITY = 'agent-cli-update.v1'
/** 업데이트를 물어볼 에이전트. 이름을 주지 않으면 orca는 claude와 codex만 답한다. 모르는 이름은 orca가 뺀다. */
const UPDATE_AGENTS = ['claude', 'codex', 'antigravity', 'opencode', 'grok', 'cursor', 'copilot', 'kimi', 'qwen-code']

/** 터미널에 찍힌 주소가 있으면 그것을 쓴다. IPv6 주소는 대괄호로 감싼다. */
function urlOf(p: Scanned): string {
  if (p.kind === 'workspace' && p.advertisedUrl) return p.advertisedUrl
  const host = p.connectHost.includes(':') && !p.connectHost.startsWith('[') ? `[${p.connectHost}]` : p.connectHost
  return `${p.protocol === 'https' ? 'https' : 'http'}://${host}:${p.port}`
}

const toPort = (p: Scanned): MachinePort => ({
  id: p.id,
  port: p.port,
  url: urlOf(p),
  kind: p.kind,
  ...(p.pid === undefined ? {} : { pid: p.pid }),
  ...(p.processName ? { process: p.processName } : {}),
  ...(p.kind === 'workspace' ? { owner: { worktreeId: p.owner.worktreeId, name: p.owner.displayName } } : {}),
})

type RawUpdate = z.infer<typeof UpdatesShape>['updates'][number]
/** 직접 해야 하는 업데이트는 명령, 안내 페이지, 까닭 가운데 하나로 온다. */
function howOf(u: RawUpdate): CliUpdate['how'] {
  if (u.runnable) return { kind: 'run', text: u.command }
  if (u.message) return { kind: 'note', text: u.message }
  return { kind: /^https?:\/\/\S+$/i.test(u.command) ? 'page' : 'command', text: u.command }
}

export const orcaMachine = {
  ports: async (conn: OrcaConnection): Promise<MachinePorts> => {
    const r = await callOrca(conn, 'workspacePorts.scan', { background: true }, ScanShape, { timeoutMs: 30_000 })
    return { ports: r.ports.map(toPort), ...(r.unavailableReason ? { unavailable: r.unavailableReason } : {}) }
  },
  /** 워크트리의 프로세스만 끝낸다. orca가 끝내기 직전에 포트와 주인을 다시 확인한다. */
  stopPort: async (conn: OrcaConnection, a: StopPortRequest): Promise<StopPortResult> => {
    const r = await callOrca(conn, 'workspacePorts.kill', { pid: a.pid, port: a.port }, KillShape, {
      timeoutMs: 30_000,
    })
    return r.ok ? { state: 'stopped' } : { state: 'refused', reason: r.reason }
  },
  resources: async (conn: OrcaConnection): Promise<MachineResources> => {
    const r = await callOrca(conn, 'diagnostics.memory', { includeAgents: true }, MemoryShape, { timeoutMs: 30_000 })
    return {
      memory: { used: r.host.usedMemory, total: r.host.totalMemory, percent: r.host.memoryUsagePercent },
      cores: r.host.cpuCoreCount,
      orca: { memory: r.totalMemory, cpu: r.totalCpu },
      worktrees: r.worktrees.map((w) => ({
        worktreeId: w.worktreeId,
        name: w.worktreeName,
        repo: w.repoName,
        memory: w.memory,
        cpu: w.cpu,
        terminals: w.sessions.length,
        agents: w.chats?.length ?? 0,
      })),
    }
  },
  updates: async (conn: OrcaConnection): Promise<CliUpdates> => {
    const r = await callOrca(conn, 'agentCliUpdate.check', { agents: UPDATE_AGENTS }, UpdatesShape, {
      timeoutMs: 120_000,
    })
    return {
      supported: true,
      updates: r.updates.map((u) => ({
        agent: u.agent,
        installed: u.installedVersion,
        latest: u.latestVersion,
        how: howOf(u),
      })),
    }
  },
  runUpdate: async (conn: OrcaConnection, agent: string): Promise<RunCliUpdateResult> => {
    const r = await callOrca(conn, 'agentCliUpdate.run', { agent }, RunShape, { timeoutMs: 15 * 60_000 })
    return r.ok ? { state: 'done' } : { state: 'failed', output: r.output }
  },
}
export type OrcaMachine = typeof orcaMachine
