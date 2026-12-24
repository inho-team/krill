import * as z from 'zod'

/** 기기에서 열린 포트 하나. owner가 있으면 워크트리의 것이고, 그것만 끝낼 수 있다. */
export type MachinePort = {
  id: string
  port: number
  /** 그 기기에서 여는 주소. */
  url: string
  pid?: number
  process?: string
  kind: 'workspace' | 'container' | 'external'
  owner?: { worktreeId: string; name: string }
}
/** unavailable: 그 기기가 포트를 읽지 못한 까닭. */
export type MachinePorts = { ports: MachinePort[]; unavailable?: string }

export const StopPortRequest = z
  .object({ pid: z.number().int().positive(), port: z.number().int().min(1).max(65535) })
  .strict()
export type StopPortRequest = z.infer<typeof StopPortRequest>
/** refused: 그사이 주인이 바뀌었거나 이미 닫혀 orca가 끝내지 않았다. */
export type StopPortResult = { state: 'stopped' } | { state: 'refused'; reason: string }

/** 바이트. cpu는 코어 하나를 100으로 센 값이라 100을 넘을 수 있다. */
type Use = { memory: number; cpu: number }
export type MachineResources = {
  memory: { used: number; total: number; percent: number }
  cores: number
  /** orca와 그 안의 터미널·에이전트가 쓰는 전부. */
  orca: Use
  worktrees: (Use & { worktreeId: string; name: string; repo: string; terminals: number; agents: number })[]
}

/** 새 버전이 나온 에이전트 CLI. how가 run이면 단추로 올리고, 아니면 사용자가 직접 한다. */
export type CliUpdate = {
  agent: string
  installed: string
  latest: string
  how: { kind: 'run' | 'command' | 'page' | 'note'; text: string }
}
/** supported가 거짓이면 그 기기의 orca가 이 기능을 모른다. */
export type CliUpdates = { supported: boolean; updates: CliUpdate[] }
export const RunCliUpdateRequest = z.object({ agent: z.string().regex(/^[a-z0-9-]{1,40}$/) }).strict()
export type RunCliUpdateRequest = z.infer<typeof RunCliUpdateRequest>
export type RunCliUpdateResult = { state: 'done' } | { state: 'failed'; output: string }
