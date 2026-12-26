import {
  withoutCalls,
  type AgentAnswer,
  type AgentItem,
  type AgentQuestion,
  type AgentStatus,
  type AgentSummary,
} from '@pitter/protocol'
import type * as z from 'zod'
import { orca } from './orca-runtime.js'
import { fileName, splitReferences } from './agent-files.js'
import { answerParts } from './answer-parts.js'
import { withImages } from './chat-image.js'
import { UnexpectedOrcaResponse } from './expect-shape.js'

// Converts journal items of an orca structured agent session into Pitter items.
// The screen does not know the orca format. Unknown body kinds are not dropped but shown as kind 'unknown'.

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
/** Error for a mismatched shape, carrying the method name and the received value. */
export const badShape = (method: string, raw: unknown, message: string) =>
  new UnexpectedOrcaResponse(method, raw, [{ code: 'custom', path: [], message } as unknown as z.core.$ZodIssue])
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Shortens tool input to one line. For common command and path fields only the value is used. */
function inputText(input: unknown): string {
  if (typeof input === 'string') return input
  if (isObj(input)) {
    for (const k of ['file_path', 'filePath', 'path', 'command', 'cmd'])
      if (typeof input[k] === 'string') return input[k]
  }
  const s = JSON.stringify(input) ?? ''
  return s.length > 400 ? `${s.slice(0, 400)}…` : s
}

function payloadText(v: unknown): string | undefined {
  if (typeof v === 'string') return v
  if (isObj(v) && typeof v.head === 'string') return v.truncated ? `${v.head}…` : v.head
  return undefined
}

const toolState = (v: unknown, endedAs?: unknown): NonNullable<AgentItem['tool']>['state'] =>
  v === 'interrupted' || (v === 'failed' && endedAs === 'interrupted')
    ? 'interrupted'
    : v === 'running' || v === 'failed'
      ? v
      : 'completed'

function mapMessage(base: { id: string; revision: number }, body: Obj, raw: Obj): AgentItem {
  const blocks = Array.isArray(body.blocks) ? body.blocks.filter(isObj) : []
  const texts = blocks.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text as string)
  const call = blocks.find((b) => b.type === 'tool-call')
  const result = blocks.find((b) => b.type === 'tool-result')
  const text = texts.join('\n\n')
  if (call || result || body.role === 'tool') {
    const output = result ? str(result.output) : undefined
    const state =
      result?.isError === true
        ? 'failed'
        : call
          ? toolState(call.state ?? (result ? 'completed' : 'running'), call.endedAs)
          : 'completed'
    return {
      ...base,
      kind: 'tool',
      ...(text ? { text } : {}),
      tool: {
        name: str(call?.name) ?? 'result',
        input: call ? inputText(call.input) : '',
        state,
        ...(output !== undefined ? { output } : {}),
      },
    }
  }
  const kind =
    body.role === 'user'
      ? 'user'
      : body.role === 'reasoning'
        ? 'reasoning'
        : body.role === 'system'
          ? 'status'
          : 'assistant'
  const images = blocks.filter((b) => b.type === 'image-ref')
  if (kind === 'user') {
    const said = splitReferences(text)
    const files = [...images.map((b) => fileName(str(b.path) ?? 'image')), ...said.files]
    return withImages(
      {
        ...base,
        kind,
        ...(raw.agentId ||
        raw.shortened ||
        body.from ||
        body.asker ||
        body.automationRun ||
        body.orcaNotice ||
        body.restartContinuation ||
        (isObj(body.command) && body.command.idle)
          ? { excludeFromRecall: true as const }
          : {}),
        text: withoutCalls(images.length ? orca.stripSentImagePromptMarkers(said.text, images.length) : said.text),
        ...(files.length ? { files } : {}),
      },
      images.map((b) => str(b.path) ?? ''),
    )
  }
  const parts = kind === 'assistant' ? answerParts(text) : undefined
  return {
    ...base,
    kind,
    text: images.length && !text ? `[image ×${images.length}]` : text,
    ...(parts ? { parts } : {}),
  }
}

const ITEM_METHOD = 'agentSession.subscribe'

function mapQuestion(raw: unknown, id: string | undefined): AgentQuestion {
  if (!isObj(raw) || !id || typeof raw.question !== 'string' || !Array.isArray(raw.options))
    throw badShape(ITEM_METHOD, raw, 'A question has no id, question or options')
  const header = str(raw.header)
  const input = isObj(raw.freeTextInput) ? raw.freeTextInput : {}
  const initial = str(input.initialValue)
  const placeholder = str(input.placeholder)
  return {
    id,
    ...(header ? { header } : {}),
    text: raw.question,
    options: raw.options.map((o) => {
      if (!isObj(o) || typeof o.id !== 'string' || typeof o.label !== 'string')
        throw badShape(ITEM_METHOD, raw, 'An option has no id or label')
      const description = str(o.description)
      const preview = str(o.preview)
      return { id: o.id, label: o.label, ...(description ? { description } : {}), ...(preview ? { preview } : {}) }
    }),
    multi: raw.multiSelect === true,
    ...(str(raw.freeTextQuestionId)
      ? {
          free: {
            multiline: input.multiline === true,
            allowEmpty: input.allowEmpty === true,
            ...(initial ? { initial } : {}),
            ...(placeholder ? { placeholder } : {}),
          },
        }
      : {}),
    skippable: raw.skippable === true,
  }
}

/** Brings grouped questions and a single question into one shape. The id of a single question follows the same rule as orca (q1). */
function mapAsk(body: Obj): NonNullable<AgentItem['ask']> {
  if (body.questions !== undefined && !Array.isArray(body.questions))
    throw badShape(ITEM_METHOD, body, 'questions is not an array')
  const questions = body.questions
    ? body.questions.map((q) => mapQuestion(q, isObj(q) ? str(q.id) : undefined))
    : [mapQuestion(body, str(body.freeTextQuestionId) ?? 'q1')]
  const res = isObj(body.resolution) ? body.resolution : {}
  const state = res.state
  if (state !== 'pending' && state !== 'resolved' && state !== 'cancelled')
    throw badShape(ITEM_METHOD, body, `Unknown question state: ${JSON.stringify(state)}`)
  const answers = mapAnswers(res, questions)
  return { questions, state, ...(answers ? { answers } : {}) }
}

function mapAnswers(res: Obj, questions: AgentQuestion[]): AgentAnswer[] | undefined {
  if (Array.isArray(res.answers))
    return res.answers.filter(isObj).map((a) => {
      const other = str(a.other)
      return {
        questionId: str(a.questionId) ?? '',
        optionIds: Array.isArray(a.optionIds) ? a.optionIds.filter((v) => typeof v === 'string') : [],
        ...(other !== undefined ? { other } : {}),
      }
    })
  // Older orca versions keep only one chosen option.
  const [only] = questions
  const picked = str(res.selectedOptionId)
  return picked && questions.length === 1 && only!.options.some((o) => o.id === picked)
    ? [{ questionId: only!.id, optionIds: [picked] }]
    : undefined
}

function activityOf(raw: Obj, body: Obj) {
  if (
    body.kind !== 'diff' &&
    body.kind !== 'tool-call' &&
    !(
      body.kind === 'message' &&
      Array.isArray(body.blocks) &&
      body.blocks.some((b) => isObj(b) && b.type === 'tool-call')
    )
  )
    return
  const field = body.kind === 'diff' ? 'patch' : 'output'
  const value = body[field]
  try {
    return orca.journalActivity(
      typeof value === 'string'
        ? {
            ...raw,
            body: { ...body, [field]: { head: value, truncated: false, byteLength: Buffer.byteLength(value) } },
          }
        : raw,
    )
  } catch {
    // Even for an unknown tool format, the conversation text is shown as is.
    return undefined
  }
}

/** Translates one journal item. Without itemId or body, throws an error with the method name. */
export function mapAgentItem(raw: unknown): AgentItem {
  if (!isObj(raw) || typeof raw.itemId !== 'string' || !isObj(raw.body) || typeof raw.body.kind !== 'string')
    throw badShape('agentSession.subscribe', raw, 'The item has no itemId or body.kind')
  const body = raw.body
  const turnId = isObj(raw.turnScope) && raw.turnScope.kind === 'turn' ? str(raw.turnScope.turnItemId) : undefined
  const activity = activityOf(raw, body)
  const base = {
    id: raw.itemId,
    revision: typeof raw.revision === 'number' ? raw.revision : 0,
    ...(typeof raw.sequence === 'number' && Number.isSafeInteger(raw.sequence) ? { sequence: raw.sequence } : {}),
    ...(turnId ? { turnId } : {}),
    ...(activity ? { activity } : {}),
  }
  switch (body.kind) {
    case 'message':
      return mapMessage(
        {
          ...base,
          ...(typeof raw.observedAt === 'number' && raw.observedAt > 0 && raw.observedAt <= 8640000000000000
            ? { observedAt: raw.observedAt }
            : {}),
        },
        body,
        raw,
      )
    case 'tool-call': {
      const output = payloadText(body.output)
      return {
        ...base,
        kind: 'tool',
        tool: {
          name: str(body.name) ?? '',
          input: inputText(body.input),
          state: toolState(body.state, body.endedAs),
          ...(isObj(body.output) && body.output.truncated === true && typeof body.output.byteLength === 'number'
            ? { outputBytes: body.output.byteLength }
            : {}),
          ...(output !== undefined ? { output } : {}),
        },
      }
    }
    case 'approval': {
      const options = (Array.isArray(body.options) ? body.options.filter(isObj) : []).map((o) => ({
        id: str(o.id) ?? '',
        label: str(o.label) ?? '',
        intent: str(o.intent) ?? '',
      }))
      const res = isObj(body.resolution) ? body.resolution : {}
      const detail = str(body.detail)
      const description = str(body.description)
      const reason = str(body.decisionReason)
      const requiredPath = str(body.blockedPath)
      const selected = str(res.selectedOptionId)
      return {
        ...base,
        kind: 'approval',
        approval: {
          title: str(body.title) ?? str(body.toolName) ?? '',
          ...(description && description !== detail ? { description } : {}),
          ...(reason ? { reason } : {}),
          ...(requiredPath && ![description, reason, detail].includes(requiredPath) ? { requiredPath } : {}),
          ...(detail ? { detail } : {}),
          options,
          state: res.state === 'pending' || res.state === undefined ? 'pending' : 'resolved',
          ...(selected ? { selected } : {}),
        },
      }
    }
    case 'question':
      return { ...base, kind: 'question', text: str(body.question) ?? '', ask: mapAsk(body) }
    case 'diff':
      return { ...base, kind: 'diff', label: str(body.path) ?? '', text: payloadText(body.patch) ?? '' }
    case 'status':
      return { ...base, kind: 'status', text: str(body.text) ?? '' }
    case 'turn':
      return { ...base, kind: 'turn', label: str(body.state) ?? '' }
    default:
      return { ...base, kind: 'unknown', label: String(body.kind) }
  }
}

const STATUSES: readonly string[] = ['working', 'attention', 'idle']

/** Translates the session summary of agentSession.subscribeStatus. */
export function mapAgentSummary(hostId: string, raw: unknown): AgentSummary {
  if (!isObj(raw) || typeof raw.sessionId !== 'string' || typeof raw.agent !== 'string')
    throw badShape('agentSession.subscribeStatus', raw, 'The session has no sessionId or agent')
  const title = str(raw.conversationName) ?? str(raw.latestPrompt) ?? raw.agent
  const lastMessage = str(raw.lastAssistantMessage)
  const model = str(raw.model)
  const effort = str(raw.effort)
  return {
    hostId,
    sessionId: raw.sessionId,
    worktreeId: str(raw.workspaceId) ?? '',
    agent: raw.agent,
    status: (typeof raw.status === 'string' && STATUSES.includes(raw.status) ? raw.status : 'unknown') as AgentStatus,
    title: title.length > 120 ? `${title.slice(0, 120)}…` : title,
    ...(lastMessage ? { lastMessage: lastMessage.length > 200 ? `${lastMessage.slice(0, 200)}…` : lastMessage } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
  }
}
