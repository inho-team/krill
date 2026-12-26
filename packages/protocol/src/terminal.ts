import type { AgentCommand, AgentItem } from './agent.js'
import * as z from 'zod'
import { FileIds } from './composer.js'
import type { DaemonFailure } from './errors.js'
import { HostSummary } from './hosts.js'

// Orca's temporary file upload accepts up to 24MiB as Base64.
export const TERMINAL_ATTACHMENT_BYTES = 18 * 1024 * 1024
const Size = { cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(500) }
const Ref = { hostId: z.string(), terminalId: z.string() }

const Binding = z.object({ sessionId: z.string().min(1), incarnation: z.string().min(1) })
export type TerminalBinding = z.infer<typeof Binding>
export type TerminalConversation = TerminalBinding & {
  agent: string
  status: 'idle' | 'working' | 'attention'
  model?: string
  effort?: string
  commands?: AgentCommand[]
  items?: AgentItem[]
  limited?: boolean
  source?: string
  beforeOffset?: number
}
const Source = z.string().regex(/^[a-f0-9]{64}$/)
const Watch = { v: z.literal(1), ...Ref, watchId: z.string().min(1).max(128) }
const ChatAction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('probe') }),
  z.strictObject({ kind: z.literal('stop'), binding: Binding, agent: z.string().min(1) }),
  z.object({
    kind: z.literal('read'),
    binding: Binding,
    requireNative: z.boolean().optional(),
    cursor: z.object({ source: Source, beforeOffset: z.int().positive() }).optional(),
  }),
  z
    .object({
      kind: z.literal('send'),
      binding: Binding,
      files: FileIds.optional(),
      text: z
        .string()
        .trim()
        .max(64000)
        .refine((text) =>
          Array.from(text.replaceAll('\r\n', '\n')).every(
            (c) => c === '\t' || c === '\n' || (c >= ' ' && c !== '\x7f'),
          ),
        ),
    })
    .refine((a) => !!a.text || !!a.files?.length),
])
export type TerminalChatAction = z.infer<typeof ChatAction>

export function quickPromptFits(text: string) {
  return new TextEncoder().encode(JSON.stringify([{ type: 'text', text }])).byteLength <= 256 * 1024
}
const QuickBase = {
  label: z.string().trim().min(1).max(80),
  repoId: z.string().min(1).max(200).optional(),
}
export const TerminalQuickCommand = z.discriminatedUnion('kind', [
  z.object({ ...QuickBase, kind: z.literal('shell'), text: z.string().trim().min(1).max(4000), enter: z.boolean() }),
  z.object({
    ...QuickBase,
    kind: z.literal('agent'),
    text: z
      .string()
      .trim()
      .min(1)
      .max(256 * 1024)
      .refine(quickPromptFits),
    agent: z.string().regex(/^[a-z0-9-]{1,40}$/),
  }),
])
export type TerminalQuickCommand = z.infer<typeof TerminalQuickCommand>
export type SavedQuickCommand = TerminalQuickCommand & { id: string }
const TerminalQuickChange = z.object({
  id: z.string().min(1).max(80),
  before: TerminalQuickCommand,
  // Deletion must be requested explicitly too. An edit request with a missing value is rejected.
  after: TerminalQuickCommand.nullable(),
})
export type TerminalQuickChange = z.infer<typeof TerminalQuickChange>

/** Whether a program is running in the terminal. unknown means the device could not find out (not that there is none). */
export type TerminalRunning = { state: 'running' | 'idle' | 'unknown'; program?: string }
export const RenameTerminal = z.object({ terminalId: z.string().min(1), title: z.string().max(200) })

/** Path of the file uploaded to that device. */
export type TerminalFile = { path: string }

/** Screen → server (terminal) */
export const terminalClientMessages = [
  z.object({
    v: z.literal(1),
    type: z.literal('terminal.quick'),
    reqId: z.string(),
    hostId: z.string(),
    add: TerminalQuickCommand.optional(),
    change: TerminalQuickChange.optional(),
  }),
  z.object({ ...Watch, type: z.literal('terminal.watchChat'), binding: Binding, source: Source }),
  z.object({ ...Watch, type: z.literal('terminal.unwatchChat') }),
  z.object({ v: z.literal(1), type: z.literal('terminal.chat'), reqId: z.string(), ...Ref, action: ChatAction }),
  z.object({
    v: z.literal(1),
    type: z.literal('terminal.open'),
    reqId: z.string(),
    hostId: z.string(),
    worktreeId: z.string(),
    title: z.string().optional(),
    /** Folder to open the shell in. If absent or it cannot be opened, the worktree folder. */
    cwd: z.string().min(1).max(4096).optional(),
  }),
  z.object({
    v: z.literal(1),
    type: z.literal('terminal.attach'),
    reqId: z.string(),
    ...Ref,
    ...Size,
    /** A phone screen attaches. The server sets the terminal to this size (the phone size). */
    phone: z.literal(true).optional(),
  }),
  z.object({
    v: z.literal(1),
    type: z.literal('terminal.setPaneTitle'),
    reqId: z.string(),
    ...Ref,
    title: z
      .string()
      .max(1024)
      .regex(/^[^\r\n\0]*$/),
  }),
  z.object({
    v: z.literal(1),
    type: z.literal('terminal.buffer'),
    reqId: z.string(),
    ...Ref,
    action: z.enum(['clear', 'reset']),
  }),
  z.object({ v: z.literal(1), type: z.literal('terminal.input'), ...Ref, data: z.string().max(1_000_000) }),
  z.object({ v: z.literal(1), type: z.literal('terminal.resize'), ...Ref, ...Size }),
  z.object({ v: z.literal(1), type: z.literal('terminal.detach'), ...Ref }),
  /** The bell rang in a terminal that is not being viewed. */
  z.object({ v: z.literal(1), type: z.literal('terminal.bell'), ...Ref }),
  /** With reqId, answers with terminal.closed after ending it. */
  z.object({ v: z.literal(1), type: z.literal('terminal.close'), reqId: z.string().optional(), ...Ref }),
  /** The Restore button on the desktop: undoes the phone size right away. */
  z.object({ v: z.literal(1), type: z.literal('terminal.restore'), ...Ref }),
] as const

/** Server → screen (terminals and devices) */
export type TerminalServerMessage =
  | {
      v: 1
      type: 'terminal.liveChat'
      hostId: string
      terminalId: string
      watchId: string
      conversation: TerminalConversation | null
      replace: boolean
      /** The leading part that continues unchanged from the previous window of the same subscription. */
      reuse?: { from: number; count: number; firstId: string }
    }
  | {
      v: 1
      type: 'terminal.conversation'
      reqId: string
      hostId: string
      terminalId: string
      conversation: TerminalConversation | null
    }
  | { v: 1; type: 'terminal.opened'; reqId: string; hostId: string; terminalId: string }
  | { v: 1; type: 'terminal.bufferDone'; reqId: string; hostId: string; terminalId: string }
  | { v: 1; type: 'terminal.quickResult'; reqId: string; hostId: string; commands: SavedQuickCommand[] }
  | { v: 1; type: 'terminal.paneTitle'; reqId: string; hostId: string; terminalId: string; title: string | null }
  | { v: 1; type: 'terminal.closed'; reqId: string }
  | {
      v: 1
      type: 'terminal.snapshot'
      hostId: string
      terminalId: string
      serialized: string
      cols: number
      rows: number
      /** Output went missing while the daemon restarted. */
      gap?: true
      /** Current folder of the shell. */
      cwd?: string
      /** The server side answers terminal queries such as the cursor position. The screen does not answer. */
      answered?: true
    }
  | { v: 1; type: 'terminal.data'; hostId: string; terminalId: string; data: string }
  | { v: 1; type: 'terminal.ended'; hostId: string; terminalId: string; reason: string }
  | {
      v: 1
      type: 'terminal.fit'
      hostId: string
      terminalId: string
      mode: 'phone' | 'desktop'
      cols?: number
      rows?: number
      /** When it will be restored after the phone left (ms). If absent, the phone is viewing it or the phone size is kept. */
      restoreAt?: number
    }
  | { v: 1; type: 'hosts.changed'; hosts: z.infer<typeof HostSummary>[] }
  | { v: 1; type: 'tree.changed'; hostId: string }
  | {
      v: 1
      type: 'error'
      reqId?: string
      code: string
      message: string
      orcaMethod?: string
      daemonFailure?: DaemonFailure
    }
