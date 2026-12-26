import type { AgentCommand, AgentItem } from './agent.js'
import * as z from 'zod'
import { FileIds } from './composer.js'
import type { DaemonFailure } from './errors.js'
import { HostSummary } from './hosts.js'

// Orca의 임시 파일 업로드는 Base64로 24MiB까지 받는다.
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
  // 삭제 요청도 명시해야 한다. 값이 누락된 수정 요청은 거부한다.
  after: TerminalQuickCommand.nullable(),
})
export type TerminalQuickChange = z.infer<typeof TerminalQuickChange>

/** 터미널에서 프로그램이 도는가. unknown은 기기가 알아내지 못했다는 뜻이다(없다는 뜻이 아니다). */
export type TerminalRunning = { state: 'running' | 'idle' | 'unknown'; program?: string }
export const RenameTerminal = z.object({ terminalId: z.string().min(1), title: z.string().max(200) })

/** 그 기기에 올린 파일의 경로. */
export type TerminalFile = { path: string }

/** 화면 → 서버(터미널) */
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
    /** 셸을 열 폴더. 없거나 열지 못하면 워크트리 폴더다. */
    cwd: z.string().min(1).max(4096).optional(),
  }),
  z.object({
    v: z.literal(1),
    type: z.literal('terminal.attach'),
    reqId: z.string(),
    ...Ref,
    ...Size,
    /** 폰 화면이 붙는다. 서버가 터미널을 이 크기(폰 크기)로 맞춘다. */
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
  /** 보지 않는 터미널의 벨이 울렸다. */
  z.object({ v: z.literal(1), type: z.literal('terminal.bell'), ...Ref }),
  /** reqId가 있으면 끝낸 뒤 terminal.closed로 답한다. */
  z.object({ v: z.literal(1), type: z.literal('terminal.close'), reqId: z.string().optional(), ...Ref }),
  /** 데스크톱 Restore 버튼: 폰 크기를 바로 되돌린다. */
  z.object({ v: z.literal(1), type: z.literal('terminal.restore'), ...Ref }),
] as const

/** 서버 → 화면(터미널·기기) */
export type TerminalServerMessage =
  | {
      v: 1
      type: 'terminal.liveChat'
      hostId: string
      terminalId: string
      watchId: string
      conversation: TerminalConversation | null
      replace: boolean
      /** 같은 구독의 직전 창에서 변경 없이 이어지는 앞부분. */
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
      /** 데몬이 다시 시작하는 사이 출력이 빠졌다. */
      gap?: true
      /** 셸의 현재 폴더. */
      cwd?: string
      /** 커서 위치 같은 단말 질의에 서버 쪽이 답한다. 화면은 답하지 않는다. */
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
      /** 폰이 떠난 뒤 복원 예정 시각(ms). 없으면 폰이 보고 있거나 폰 크기를 유지한다. */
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
