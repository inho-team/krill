import * as z from 'zod'
import type { WorkCard } from './work.js'
import { FileIds, PermissionMode } from './composer.js'

/** Agent ids that Pitter handles (the orca structured agent ids that the screen shows). */
export const AgentId = z.string().regex(/^[a-z0-9-]{1,40}$/)

/** One piece of an agent's answer. Only orca-client knows the syntax of image lines. */
export type AgentPart =
  /** pending: the last line, which may be an image line still being written. Once the answer ends, it is plain text. */
  | { kind: 'text'; text: string; pending?: true }
  /** over: more than can be shown in one answer. */
  | { kind: 'visual'; file: string; title?: string; over?: true }

/** Result of reading one image. */
export type AgentVisual =
  /** isolated: contains a local image, so external addresses and the image's scripts are blocked. links: links that can be opened in that case. */
  | { ok: true; html: string; isolated: boolean; links: string[] }
  | { ok: false; reason: 'missing' | 'unreadable' | 'unsupported' }

/**
 * One image for a screen that cannot build the frame document itself (the phone app).
 * page is a document to load as is in an isolated WebView, and channel is the mark on the messages that document sends.
 */
export type AgentVisualPage =
  | { ok: true; page: string; channel: string; isolated: boolean; links: string[] }
  | { ok: false; reason: 'missing' | 'unreadable' | 'unsupported' }

/** Screen colors to apply to the image. Names are CSS variables such as `--background`. */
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

/** One conversation item. orca-client translates orca journal items into this shape (the screen does not know the orca format). */
/** One question an agent asks a person. */
export type AgentQuestion = {
  id: string
  header?: string
  text: string
  options: { id: string; label: string; description?: string; preview?: string }[]
  /** Several can be chosen. */
  multi: boolean
  /** If present, a typed answer is accepted too. */
  free?: { multiline: boolean; allowEmpty: boolean; initial?: string; placeholder?: string }
  /** Can be answered with an empty value. */
  skippable: boolean
}

export const ANSWER_MAX_BYTES = 64 * 1024
/** Answer to one question. A skipped question has empty optionIds and no other. */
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

/** One image attached to a message. data is base64. ok is false if it was deleted or cannot be read. */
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
  /** Approvals and questions in earlier history are read-only. */
  historical?: true
  /** Text from another sender or a partially received body is not loaded into the composer. */
  excludeFromRecall?: true
  id: string
  revision: number
  kind: 'user' | 'assistant' | 'reasoning' | 'tool' | 'approval' | 'question' | 'diff' | 'status' | 'turn' | 'unknown'
  /** Text of a bubble, an answer or a status line. */
  text?: string
  /** Names of the files the user attached to this message. */
  files?: string[]
  /** How many of the first files are images that can be viewed again. */
  images?: number
  /** An opaque key used only while reading the image bundle of a terminal record. */
  imageKey?: string
  /** Present only when the answer has places for images. text is the original text as is. */
  parts?: AgentPart[]
  /** Present when kind is question. A grouped question has several. */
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
  /** A short label, such as a diff path, a turn status or the original kind of an unknown item. */
  label?: string
}

/** One question or approval waiting for an answer. item has kind approval or question. */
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
  /** The terminal, for an agent running in one. Same as sessionId. */
  terminalId?: string
  /** Finished its work and is resting (terminal agents only). */
  done?: true
  /** A session of a repository hidden in orca. It is left out of lists and counts, and used as is in a tab that is already open. */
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
/** With empty text, there must at least be a file. */
const hasContent = (m: { text: string; files?: string[] | undefined }) => m.text.length > 0 || !!m.files?.length

/** A message the device holds while the agent is working. */
export type QueuedMessage = {
  id: string
  text: string
  files?: string[]
  /** Version of this content. Sent along with an edit so that another edit made in the meantime is not overwritten. */
  version: string
  /** returned: sending was attempted, failed, and it came back. */
  state: 'waiting' | 'returned'
  /** Not sent automatically. A person has to send it. */
  held: boolean
  /** Commands and automatic runs specified by the device are not inserted into ongoing work. */
  command?: true
  automationRun?: true
  targetAgent?: string
  editable: boolean
}
/** With paused, everything waits until the user presses Resume sending. */
export type AgentQueue = {
  messages: QueuedMessage[]
  paused: boolean
  /** The device supports reordering. */
  movable?: boolean
}

export const QueueAction = z.discriminatedUnion('op', [
  z.object({ op: z.literal('send'), messageId: z.string().min(1) }).strict(),
  z.object({ op: z.literal('remove'), messageId: z.string().min(1) }).strict(),
  z.object({ op: z.literal('edit'), messageId: z.string().min(1), version: z.string(), text: Text }).strict(),
  z.object({ op: z.literal('resume') }).strict(),
  // The position is given by a neighboring message instead of an index. It does not land in the wrong place even if the list changes in the meantime.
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

/** Screen → server (agent) */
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
      /** When started as a member, the server adds the instructions and binds the session to the member. */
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
  /** With reqId, answers with agent.done after sending. */
  z
    .object({
      v: z.literal(1),
      type: z.literal('agent.send'),
      /** Sends this message right away even on devices that support a queue. */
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
    /** If present, answers with agent.done after the device receives it. */
    reqId: z.string().optional(),
    ...S,
    itemId: z.string(),
    revision: z.number().int(),
    optionId: z.string(),
  }),
  /** Answers a question. Replies with agent.done when the device receives it, and otherwise with an error carrying the same reqId. */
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
  /** Handles queued messages. The reply is the same as for agent.answer. */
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
      /** If present, answers with agent.done after the change. */
      reqId: z.string().optional(),
    })
    .refine((m) => m.key !== 'permissionMode' || PermissionMode.safeParse(m.value).success),
  z.object({ v: z.literal(1), type: z.literal('agent.close'), ...S }),
  /** Receives questions and approvals waiting for an answer without attaching to the chat. asks.changed arrives on every change. */
  z.object({ v: z.literal(1), type: z.literal('asks.watch'), on: z.boolean() }).strict(),
  /** Turned on only while the work floor is viewed. The current list and changed lists arrive as work.changed. */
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

/** Server → screen (agent) */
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
  /** Does not include questions from terminal agents. */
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
      /** If absent, the queue is unchanged. */
      queue?: AgentQueue
    }
  | { v: 1; type: 'agent.ended'; hostId: string; sessionId: string; reason: string }
  | {
      v: 1
      type: 'agent.optionsResult'
      reqId: string
      models: AgentModel[]
      /** permissionMode is the value from the device as is. It may be a value that cannot be chosen (such as following the agent's settings). */
      current: { model?: string; effort?: string; permissionMode?: string }
      /** Permissions that can be chosen. If empty, permissions cannot be chosen in this chat. */
      permissionModes: PermissionMode[]
    }
  | { v: 1; type: 'agent.done'; reqId: string }
  | { v: 1; type: 'agent.terminalOpened'; reqId: string; hostId: string; terminalId: string; warning?: string }
