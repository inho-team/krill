import * as z from 'zod'
import type { WorkCard } from './work.js'
import { FileIds, PermissionMode } from './composer.js'

/** Pitter가 다루는 에이전트 id(orca structured agent id 가운데 화면에 내는 것). */
export const AgentId = z.string().regex(/^[a-z0-9-]{1,40}$/)

/** 에이전트의 답 한 조각. 그림 줄의 문법은 orca-client만 안다. */
export type AgentPart =
  /** pending: 그림 줄이 쓰이는 중일 수 있는 마지막 줄. 답이 끝나면 그냥 글이다. */
  | { kind: 'text'; text: string; pending?: true }
  /** over: 한 답에 보여 줄 수 있는 수를 넘었다. */
  | { kind: 'visual'; file: string; title?: string; over?: true }

/** 그림 하나를 읽은 결과. */
export type AgentVisual =
  /** isolated: 로컬 이미지가 들어 있어 외부 주소와 그림의 스크립트를 막는다. links: 이때 열 수 있는 링크. */
  | { ok: true; html: string; isolated: boolean; links: string[] }
  | { ok: false; reason: 'missing' | 'unreadable' | 'unsupported' }

/**
 * 스스로 틀 문서를 만들지 못하는 화면(폰 앱)이 받는 그림 한 장.
 * page는 격리한 WebView에 그대로 띄우는 문서이고, channel은 그 문서가 보내는 메시지의 표시다.
 */
export type AgentVisualPage =
  | { ok: true; page: string; channel: string; isolated: boolean; links: string[] }
  | { ok: false; reason: 'missing' | 'unreadable' | 'unsupported' }

/** 그림에 입힐 화면의 색. 이름은 `--background` 같은 CSS 변수다. */
export const VisualPageRequest = z
  .object({
    session: z.string().min(1).max(1024),
    file: z.string().min(1).max(4096),
    lang: z.enum(['ko', 'en']).optional(),
    theme: z
      .object({
        colorScheme: z.enum(['light', 'dark']),
        tokens: z
          .record(z.string().regex(/^--[a-z0-9-]{1,60}$/), z.string().max(200))
          .refine((v) => Object.keys(v).length <= 64),
      })
      .strict(),
  })
  .strict()
export type VisualPageRequest = z.infer<typeof VisualPageRequest>

/** 대화 항목 하나. orca journal 항목을 orca-client가 이 모양으로 번역한다(화면은 orca 형식을 모른다). */
/** 에이전트가 사람에게 묻는 질문 하나. */
export type AgentQuestion = {
  id: string
  header?: string
  text: string
  options: { id: string; label: string; description?: string; preview?: string }[]
  /** 여러 개를 고를 수 있다. */
  multi: boolean
  /** 있으면 직접 쓴 답도 받는다. */
  free?: { multiline: boolean; allowEmpty: boolean; initial?: string; placeholder?: string }
  /** 비워 두고 답할 수 있다. */
  skippable: boolean
}

export const ANSWER_MAX_BYTES = 64 * 1024
/** 질문 하나의 답. 건너뛴 질문은 optionIds가 비고 other가 없다. */
export const AgentAnswer = z
  .object({
    questionId: z.string().min(1).max(1024),
    optionIds: z.array(z.string().min(1).max(1024)).max(64),
    other: z
      .string()
      .refine((v) => new TextEncoder().encode(v).length <= ANSWER_MAX_BYTES)
      .optional(),
  })
  .strict()
export type AgentAnswer = z.infer<typeof AgentAnswer>

/** 메시지에 붙인 그림 하나. data는 base64다. 지웠거나 읽을 수 없으면 ok가 false다. */
export type AgentImage = { ok: true; mimeType: string; data: string } | { ok: false }

export type PromptSuggestion = { id: string; text: string }
export type AgentItem = {
  turnId?: string
  activity?: {
    edits?: {
      path: string
      oldPath?: string
      added: number
      removed: number
      deleted?: true
      partial?: true
      callId?: string
      owner?: string
    }[]
    opened?: { url: string; number: number; provider: 'github' | 'gitlab' }[]
  }
  observedAt?: number
  sequence?: number
  /** 이전 기록의 승인과 질문은 읽기만 한다. */
  historical?: true
  /** 다른 발신자의 글이나 일부만 받은 본문은 작성창으로 불러오지 않는다. */
  excludeFromRecall?: true
  id: string
  revision: number
  kind: 'user' | 'assistant' | 'reasoning' | 'tool' | 'approval' | 'question' | 'diff' | 'status' | 'turn' | 'unknown'
  /** 말풍선·답·상태 줄의 글. */
  text?: string
  /** 사용자가 이 말에 붙인 파일 이름. */
  files?: string[]
  /** files의 앞쪽 몇 개가 다시 볼 수 있는 그림인지. */
  images?: number
  /** 터미널 기록의 그림 묶음을 읽는 동안만 쓰는 불투명한 키. */
  imageKey?: string
  /** 답에 그림 자리가 있을 때만 있다. text는 원래 글 그대로다. */
  parts?: AgentPart[]
  /** kind가 question일 때 있다. 묶음 질문은 여러 개다. */
  ask?: { questions: AgentQuestion[]; state: 'pending' | 'resolved' | 'cancelled'; answers?: AgentAnswer[] }
  tool?: {
    name: string
    input: string
    state: 'running' | 'completed' | 'failed' | 'interrupted'
    output?: string
    outputBytes?: number
  }
  approval?: {
    description?: string
    reason?: string
    requiredPath?: string
    title: string
    detail?: string
    options: { id: string; label: string; intent: string }[]
    state: 'pending' | 'resolved'
    selected?: string
  }
  /** diff 경로, turn 상태, 모르는 항목의 원래 종류 같은 짧은 표시. */
  label?: string
}

/** 답을 기다리는 질문이나 승인 하나. item은 kind가 approval이나 question이다. */
export type PendingAsk = { hostId: string; sessionId: string; item: AgentItem }

export type AgentStatus = 'working' | 'attention' | 'idle' | 'unknown'

export type AgentSummary = {
  hostId: string
  sessionId: string
  worktreeId: string
  agent: string
  status: AgentStatus
  title: string
  lastMessage?: string
  model?: string
  effort?: string
  /** 터미널에서 도는 에이전트면 그 터미널. sessionId와 같다. */
  terminalId?: string
  /** 맡은 일을 마쳐 쉬는 중이다(터미널 에이전트만). */
  done?: true
  /** orca에서 숨긴 저장소의 세션이다. 목록과 개수에서 빼고, 이미 연 탭에는 그대로 쓴다. */
  hidden?: true
  updatedAt: number
}

export type AgentCommand = {
  opensInTerminal?: true
  kind: 'command' | 'skill'
  name: string
  displayName?: string
  description?: string
  argumentHint?: string
  unavailableReason?: string
  mcp?: true
}
export type AgentCommands = { commands: AgentCommand[]; pending: boolean }

export type AgentModel = {
  id: string
  label: string
  isDefault: boolean
  defaultEffort?: string
  efforts: { value: string; label: string }[]
}

const HistoryCursor = z.object({ epoch: z.string().min(1).max(512), sequence: z.number().int().positive() })
export type AgentHistoryCursor = z.infer<typeof HistoryCursor>
const S = { hostId: z.string(), sessionId: z.string() }
const Text = z.string().max(256 * 1024)
/** 글이 비면 파일이라도 있어야 한다. */
const hasContent = (m: { text: string; files?: string[] | undefined }) => m.text.length > 0 || !!m.files?.length

/** 에이전트가 일하는 동안 기기가 맡아 둔 메시지. */
export type QueuedMessage = {
  id: string
  text: string
  files?: string[]
  /** 이 내용의 판. 고칠 때 함께 보내 그 사이의 다른 수정을 덮어쓰지 않는다. */
  version: string
  /** returned: 보내려다 실패해 돌아왔다. */
  state: 'waiting' | 'returned'
  /** 저절로 보내지 않는다. 사람이 보내야 한다. */
  held: boolean
  /** 기기가 지정한 명령과 자동 실행은 진행 중인 작업에 끼워 넣지 않는다. */
  command?: true
  automationRun?: true
  targetAgent?: string
  editable: boolean
}
/** paused면 이어 보내기를 누를 때까지 모두 기다린다. */
export type AgentQueue = {
  messages: QueuedMessage[]
  paused: boolean
  /** 기기가 순서 바꾸기를 안다. */
  movable?: boolean
}

export const QueueAction = z.discriminatedUnion('op', [
  z.object({ op: z.literal('send'), messageId: z.string().min(1) }).strict(),
  z.object({ op: z.literal('remove'), messageId: z.string().min(1) }).strict(),
  z.object({ op: z.literal('edit'), messageId: z.string().min(1), version: z.string(), text: Text }).strict(),
  z.object({ op: z.literal('resume') }).strict(),
  // 순번 대신 옆 메시지로 자리를 정한다. 그 사이 목록이 바뀌어도 엉뚱한 곳에 놓이지 않는다.
  z
    .object({
      op: z.literal('move'),
      messageId: z.string().min(1),
      side: z.enum(['before', 'after']),
      anchorId: z.string().min(1),
    })
    .strict(),
])
export type QueueAction = z.infer<typeof QueueAction>

/** 화면 → 서버(에이전트) */
export const agentClientMessages = [
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.assistant'),
      reqId: z.string(),
      hostId: z.string(),
      text: Text,
      permissionMode: PermissionMode.optional(),
      files: FileIds.optional(),
    })
    .strict()
    .refine(hasContent),
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.create'),
      reqId: z.string(),
      hostId: z.string(),
      worktreeId: z.string(),
      agent: AgentId,
      text: Text,
      model: z.string().optional(),
      effort: z.string().optional(),
      permissionMode: PermissionMode.optional(),
      files: FileIds.optional(),
      /** 팀원으로 시작하면 서버가 지시문을 붙이고 세션을 팀원에 묶는다. */
      memberId: z.string().optional(),
    })
    .refine(hasContent),
  z.object({
    v: z.literal(1),
    type: z.literal('agent.toolOutput'),
    reqId: z.string(),
    ...S,
    itemId: z.string().min(1),
    revision: z.number().int().nonnegative(),
  }),
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.skills'),
      reqId: z.string(),
      hostId: z.string(),
      worktreeId: z.string().min(1),
      agent: z.enum(['claude', 'codex']),
    })
    .strict(),
  z.object({ v: z.literal(1), type: z.literal('agent.commands'), reqId: z.string(), ...S }).strict(),
  z.object({ v: z.literal(1), type: z.literal('agent.older'), reqId: z.string(), ...S, cursor: HistoryCursor }),
  z.object({
    v: z.literal(1),
    type: z.literal('agent.attach'),
    promptSuggestions: z.literal(true).optional(),
    reqId: z.string(),
    ...S,
  }),
  z.object({ v: z.literal(1), type: z.literal('agent.detach'), ...S }),
  /** reqId가 있으면 보낸 뒤 agent.done으로 답한다. */
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.send'),
      /** 대기열을 지원하는 기기에서도 이 메시지는 바로 보낸다. */
      immediate: z.literal(true).optional(),
      reqId: z.string().optional(),
      ...S,
      text: Text,
      files: FileIds.optional(),
    })
    .refine(hasContent),
  z.object({ v: z.literal(1), type: z.literal('agent.stop'), ...S }),
  z.object({
    v: z.literal(1),
    type: z.literal('agent.approve'),
    /** 있으면 기기가 받은 뒤 agent.done으로 답한다. */
    reqId: z.string().optional(),
    ...S,
    itemId: z.string(),
    revision: z.number().int(),
    optionId: z.string(),
  }),
  /** 질문에 답한다. 기기가 받으면 agent.done으로, 아니면 같은 reqId의 오류로 답한다. */
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.answer'),
      reqId: z.string(),
      ...S,
      itemId: z.string(),
      revision: z.number().int(),
      answers: z.array(AgentAnswer).min(1).max(4),
    })
    .strict(),
  /** 대기 중인 메시지를 다룬다. 답은 agent.answer와 같다. */
  z.object({ v: z.literal(1), type: z.literal('agent.queue'), reqId: z.string(), ...S, action: QueueAction }).strict(),
  z.object({
    v: z.literal(1),
    type: z.literal('agent.options'),
    reqId: z.string(),
    hostId: z.string(),
    sessionId: z.string().optional(),
    agent: AgentId.optional(),
    worktreeId: z.string().optional(),
  }),
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.setOption'),
      ...S,
      key: z.enum(['model', 'effort', 'permissionMode']),
      value: z.string().min(1).max(200),
      /** 있으면 바꾼 뒤 agent.done으로 답한다. */
      reqId: z.string().optional(),
    })
    .refine((m) => m.key !== 'permissionMode' || PermissionMode.safeParse(m.value).success),
  z.object({ v: z.literal(1), type: z.literal('agent.close'), ...S }),
  /** 답을 기다리는 질문과 승인을 채팅에 붙지 않고 받는다. 바뀔 때마다 asks.changed가 온다. */
  z.object({ v: z.literal(1), type: z.literal('asks.watch'), on: z.boolean() }).strict(),
  /** 작업 현장을 보는 동안만 켠다. 지금 목록과 바뀐 목록이 work.changed로 온다. */
  z.object({ v: z.literal(1), type: z.literal('work.watch'), on: z.boolean() }).strict(),
  z.object({ v: z.literal(1), type: z.literal('agent.forkTerminal'), reqId: z.string(), ...S }).strict(),
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.startTerminal'),
      reqId: z.string(),
      hostId: z.string(),
      worktreeId: z.string().min(1),
      agent: AgentId,
    })
    .strict(),
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.launchTerminal'),
      reqId: z.string().min(1),
      hostId: z.string().min(1),
      worktreeId: z.string().min(1),
      agent: z.enum(['claude', 'codex', 'gemini']),
      text: Text.min(1),
      model: z.string().min(1).max(256).optional(),
      effort: z.string().min(1).max(64).optional(),
    })
    .strict()
    .refine((a) => !a.effort || !!a.model),
  z.object({ v: z.literal(1), type: z.literal('agent.terminal'), reqId: z.string(), ...S }),
] as const

/** 서버 → 화면(에이전트) */
export type AgentServerMessage =
  | {
      v: 1
      type: 'agent.terminalLaunched'
      reqId: string
      hostId: string
      terminalId: string
      delivered: boolean
      warning?: string
    }
  | {
      v: 1
      type: 'agent.skillsResult'
      reqId: string
      hostId: string
      worktreeId: string
      agent: 'claude' | 'codex'
      catalog: AgentCommands
    }
  | { v: 1; type: 'agent.commandsResult'; reqId: string; hostId: string; sessionId: string; catalog: AgentCommands }
  | { v: 1; type: 'agents.changed'; hostId: string; sessions: AgentSummary[]; available: string[] }
  /** 터미널 에이전트의 질문은 들어 있지 않다. */
  | { v: 1; type: 'asks.changed'; asks: PendingAsk[] }
  | { v: 1; type: 'work.changed'; cards: WorkCard[] }
  | { v: 1; type: 'agent.created'; reqId: string; hostId: string; sessionId: string }
  | {
      v: 1
      type: 'agent.toolResult'
      reqId: string
      hostId: string
      sessionId: string
      itemId: string
      revision: number
      output: { text: string; totalBytes?: number } | null
    }
  | {
      v: 1
      type: 'agent.olderPage'
      reqId: string
      hostId: string
      sessionId: string
      items: AgentItem[]
      older?: AgentHistoryCursor
    }
  | {
      v: 1
      type: 'agent.snapshot'
      promptSuggestion?: PromptSuggestion | null
      startedAt?: number
      older?: AgentHistoryCursor
      hostId: string
      sessionId: string
      items: AgentItem[]
      working: boolean
      queue?: AgentQueue
    }
  | {
      v: 1
      type: 'agent.items'
      promptSuggestion?: PromptSuggestion | null
      startedAt?: number
      hostId: string
      sessionId: string
      items: AgentItem[]
      removed: string[]
      working?: boolean
      contextPercent?: number
      /** 없으면 대기열은 그대로다. */
      queue?: AgentQueue
    }
  | { v: 1; type: 'agent.ended'; hostId: string; sessionId: string; reason: string }
  | {
      v: 1
      type: 'agent.optionsResult'
      reqId: string
      models: AgentModel[]
      /** permissionMode는 기기가 준 값 그대로다. 고를 수 없는 값(에이전트 설정을 따름 등)일 수 있다. */
      current: { model?: string; effort?: string; permissionMode?: string }
      /** 고를 수 있는 권한. 비었으면 이 채팅에서 권한을 고를 수 없다. */
      permissionModes: PermissionMode[]
    }
  | { v: 1; type: 'agent.done'; reqId: string }
  | { v: 1; type: 'agent.terminalOpened'; reqId: string; hostId: string; terminalId: string; warning?: string }
