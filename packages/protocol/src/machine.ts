import * as z from 'zod'

/** One open port on the device. With owner, it belongs to a worktree, and only those can be ended. */
export type MachinePort = {
  id: string
  port: number
  /** The address to open it on that device. */
  url: string
  pid?: number
  process?: string
  kind: 'workspace' | 'container' | 'external'
  owner?: { worktreeId: string; name: string }
}
/** unavailable: why that device could not read its ports. */
export type MachinePorts = { ports: MachinePort[]; unavailable?: string }

export const StopPortRequest = z
  .object({ pid: z.number().int().positive(), port: z.number().int().min(1).max(65535) })
  .strict()
export type StopPortRequest = z.infer<typeof StopPortRequest>
/** refused: the owner changed in the meantime or it was already closed, so orca did not end it. */
export type StopPortResult = { state: 'stopped' } | { state: 'refused'; reason: string }

/** Bytes. cpu counts one core as 100, so it can exceed 100. */
type Use = { memory: number; cpu: number }
export type MachineResources = {
  memory: { used: number; total: number; percent: number }
  cores: number
  /** Everything used by orca and the terminals and agents in it. */
  orca: Use
  worktrees: (Use & { worktreeId: string; name: string; repo: string; terminals: number; agents: number })[]
}

/** An agent CLI with a new version. With how run, a button upgrades it; otherwise the user does it. */
export type CliUpdate = {
  agent: string
  installed: string
  latest: string
  how: { kind: 'run' | 'command' | 'page' | 'note'; text: string }
}
/** With supported false, orca on that device does not know this feature. */
export type CliUpdates = { supported: boolean; updates: CliUpdate[] }
export const RunCliUpdateRequest = z.object({ agent: z.string().regex(/^[a-z0-9-]{1,40}$/) }).strict()
export type RunCliUpdateRequest = z.infer<typeof RunCliUpdateRequest>
export type RunCliUpdateResult = { state: 'done' } | { state: 'failed'; output: string }
