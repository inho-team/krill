import * as z from 'zod'
import { HostSummary } from './hosts.js'

const Size = { cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(500) }
const Ref = { hostId: z.string(), terminalId: z.string() }

/** 화면 → 서버 */
export const ClientMessage = z.discriminatedUnion('type', [
  z.object({
    v: z.literal(1),
    type: z.literal('terminal.open'),
    reqId: z.string(),
    hostId: z.string(),
    worktreeId: z.string(),
    title: z.string().optional(),
  }),
  z.object({ v: z.literal(1), type: z.literal('terminal.attach'), reqId: z.string(), ...Ref, ...Size }),
  z.object({ v: z.literal(1), type: z.literal('terminal.input'), ...Ref, data: z.string().max(1_000_000) }),
  z.object({ v: z.literal(1), type: z.literal('terminal.resize'), ...Ref, ...Size }),
  z.object({ v: z.literal(1), type: z.literal('terminal.detach'), ...Ref }),
  z.object({ v: z.literal(1), type: z.literal('terminal.close'), ...Ref }),
])
export type ClientMessage = z.infer<typeof ClientMessage>

/** 서버 → 화면 */
export type ServerMessage =
  | { v: 1; type: 'terminal.opened'; reqId: string; hostId: string; terminalId: string }
  | {
      v: 1
      type: 'terminal.snapshot'
      hostId: string
      terminalId: string
      serialized: string
      cols: number
      rows: number
    }
  | { v: 1; type: 'terminal.data'; hostId: string; terminalId: string; data: string }
  | { v: 1; type: 'terminal.ended'; hostId: string; terminalId: string; reason: string }
  | { v: 1; type: 'hosts.changed'; hosts: z.infer<typeof HostSummary>[] }
  | { v: 1; type: 'tree.changed'; hostId: string }
  | { v: 1; type: 'error'; reqId?: string; code: string; message: string; orcaMethod?: string }
