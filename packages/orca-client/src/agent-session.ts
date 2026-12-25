import { randomUUID } from 'node:crypto'
import type {
  PromptSuggestion,
  AgentCommands,
  AgentHistoryCursor,
  AgentAnswer,
  AgentItem,
  AgentModel,
  QueueAction,
  AgentSummary,
  PermissionMode,
} from '@pitter/protocol'
import { fileReference, isInlineImage } from './agent-files.js'
import { parseQueue, type QueueState } from './agent-queue.js'
import { badShape, mapAgentItem, mapAgentSummary } from './agent-items.js'
import {
  AnswerUnsupported,
  AutoPermissionUnavailable,
  ClearBlocked,
  OrcaRpcError,
  QuestionGone,
  QueuedChanged,
  QueuedGone,
  transportError,
} from './errors.js'
import { UnexpectedOrcaResponse } from './expect-shape.js'
import { orca, type RemoteRuntimeTransportCallbacks, type RuntimeRpcResponse } from './orca-runtime.js'
import { callOrcaRaw, ensureClientHome, type OrcaConnection } from './rpc.js'
import type { TerminalEnd } from './terminal-stream.js'

// orca structured agent session(native chat) 호출과 구독. 클론 조사 요약은 B1b 계획 "orca API 요약".

/** Pitter가 밝히는 client capability. 호스트가 이 이름을 몰라도 무시한다. */
export const AGENT_CLIENT_CAPABILITIES = [
  'agent-session.structured.v1',
  'agent-session.structured.claude.v1',
  'agent-session.structured.registered-agents.v1',
  'agentSession.create.message.v1',
  'agent-session.turn-item.v1',
  'agent-session.commands-on-request.v1',
  // 그림이 든 대기 메시지도 받는다.
  'agent-session.queued-image-cards.v1',
] as const

const opts = { capabilities: AGENT_CLIENT_CAPABILITIES, timeoutMs: 30_000 }
type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 실패 응답·거절(refusal)을 메서드 이름을 담은 오류로 바꾸고, 성공 값을 돌려준다. */
function unwrap(method: string, response: RuntimeRpcResponse<unknown>): Obj {
  if (!response.ok) throw new OrcaRpcError(method, response.error.code, response.error.message, response.error.data)
  const r = response.result
  if (!isObj(r)) throw badShape(method, r, '결과가 객체가 아니다')
  if (r.ok === false) {
    const refusal = isObj(r.refusal) ? r.refusal : {}
    const code = typeof refusal.code === 'string' ? refusal.code : 'refused'
    throw new OrcaRpcError(method, code, typeof refusal.message === 'string' ? refusal.message : code, refusal.details)
  }
  return r
}

async function call(conn: OrcaConnection, method: string, params: unknown, timeoutMs = opts.timeoutMs): Promise<Obj> {
  return unwrap(method, await callOrcaRaw(conn, method, params, { ...opts, timeoutMs }))
}

const fenceOf = (r: Obj, fallback: number) => (typeof r.fence === 'number' ? r.fence : fallback)
/** orca는 fence를 양수 또는 null(확인 안 함)로만 받는다. Pitter의 0은 "아직 모름"이다. */
const expectedFence = (fence: number) => (fence > 0 ? fence : null)

/** 쓰기 요청: envelope(작업 id·fence·지문)를 붙여 보낸다. 지문 method가 메서드 이름과 다를 수 있다(승인). */
async function mutate(
  conn: OrcaConnection,
  method: string,
  sessionId: string,
  fence: number,
  fields: Obj,
  fingerprintMethod = method,
  timeoutMs?: number,
): Promise<{ fence: number; value: unknown }> {
  const envelope = {
    sessionId,
    clientOperationId: orca.createStructuredAgentSessionOperationId(() => randomUUID()),
    expectedRuntimeFence: expectedFence(fence),
    payloadFingerprint: orca.structuredAgentSessionPayloadFingerprint({ method: fingerprintMethod, sessionId, fields }),
  }
  const r = await call(conn, method, { envelope, ...fields }, timeoutMs)
  return { fence: fenceOf(r, fence), value: r.value }
}

/** images는 그 기기에 올린 그림의 경로다. */
const userBody = (text: string, images: string[] = []) => ({
  kind: 'message',
  role: 'user',
  blocks: [
    ...(text || !images.length ? [{ type: 'text', text }] : []),
    ...images.map((path) => ({ type: 'image-ref', path })),
  ],
})

/** 기기 orca가 가진 structured agent id 목록. */
export async function listAgents(conn: OrcaConnection): Promise<string[]> {
  const r = await call(conn, 'agentSession.agents', {})
  if (!Array.isArray(r.agents)) throw badShape('agentSession.agents', r, 'agents가 배열이 아니다')
  return r.agents.map((a) => {
    if (!isObj(a) || typeof a.agent !== 'string') throw badShape('agentSession.agents', r, 'agent id가 문자열이 아니다')
    return a.agent
  })
}

type SessionPicks = {
  model?: string | undefined
  effort?: string | undefined
  permissionMode?: PermissionMode | undefined
}

/** 새 세션의 선택. 모델을 고르지 않았으면 기기의 기본 모델을 그대로 두고 권한만 얹는다. */
function createOptions(a: SessionPicks) {
  const options: Record<string, string> = {}
  if (a.model) options.model = a.model
  if (a.effort) options.effort = a.effort
  const replaces = Object.keys(options).length > 0
  if (a.permissionMode) options.permissionMode = a.permissionMode
  return {
    ...(replaces ? { optionsMode: 'replace-model-selection' as const } : {}),
    ...(Object.keys(options).length ? { options } : {}),
  }
}

/** 새 세션을 만들고 첫 메시지를 함께 보낸다. */
export async function createAgentSession(
  conn: OrcaConnection,
  args: { worktreeId: string; agent: string; text: string } & SessionPicks,
): Promise<{ sessionId: string; fence: number }> {
  const sessionId = `krill-${randomUUID()}`
  const params = orca.structuredAgentSessionCreateParams({
    sessionId,
    worktree: `id:${args.worktreeId}`,
    agent: args.agent,
    firstMessage: { clientMessageId: randomUUID(), body: userBody(args.text) },
    ...createOptions(args),
    randomUuid: () => randomUUID(),
  })
  const r = await call(conn, 'agentSession.create', params)
  const value = isObj(r.value) ? r.value : r
  return {
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : sessionId,
    fence: fenceOf(value, fenceOf(r, 0)),
  }
}

/** 첫 메시지 없이 정한 ID로 채팅을 만든다. 응답을 잃으면 SendOutcomeUnknown. */
export async function createEmptyAgentSession(
  conn: OrcaConnection,
  a: { sessionId: string; worktreeId: string; agent: string } & SessionPicks,
): Promise<void> {
  const method = 'agentSession.create'
  const params = orca.structuredAgentSessionCreateParams({
    sessionId: a.sessionId,
    worktree: `id:${a.worktreeId}`,
    agent: a.agent,
    ...createOptions(a),
    randomUuid: () => randomUUID(),
  })
  const response = await callOrcaRaw(conn, method, params, opts).catch((e: unknown) => {
    throw transportError(method, e)
  })
  unwrap(method, response)
}

export async function sendAgentMessage(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  text: string,
  images: string[] = [],
  /** queue면 일하는 중일 때 기기가 맡아 두었다가 보낸다. 기기에 `agent-session.queued-messages.v2`가 있어야 한다. */
  how: { queue?: boolean } = {},
): Promise<{ fence: number }> {
  const params = orca.structuredAgentSessionMessageSendMutation({
    sessionId,
    clientOperationId: orca.createStructuredAgentSessionOperationId(() => randomUUID()),
    expectedRuntimeFence: expectedFence(fence),
    body: userBody(text, images),
    ...(how.queue ? { delivery: 'queue-if-active' as const } : {}),
  })
  const r = await call(conn, 'agentSession.send', params)
  return { fence: fenceOf(r, fence) }
}

/** orca가 대화 명령의 답을 기다리는 시간과 같다(AGENT_SESSION_CONVERSATION_COMMAND_TIMEOUT_MS). */
const CLEAR_TIMEOUT_MS = 195_000
/** 지금 하는 일이 끝나면 다시 할 수 있는 거절. */
const CLEAR_LATER = [
  'turnActive',
  'messagesUnsettled',
  'promptPending',
  'backgroundTasksRunning',
  'handoffInFlight',
  'conversationCommandInFlight',
]

/** 대화를 비운다. 세션은 그대로다. `/clear`를 글로 보내면 비워지지 않고, 작업 중으로 남는 기기도 있다. */
export async function clearAgentSession(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
): Promise<{ fence: number }> {
  const method = 'agentSession.conversationCommand'
  const r = await mutate(conn, method, sessionId, fence, { command: 'clear' }, method, CLEAR_TIMEOUT_MS).catch(
    (e: unknown) => {
      const reason = e instanceof OrcaRpcError && isObj(e.data) ? e.data.reason : undefined
      throw typeof reason === 'string' && CLEAR_LATER.includes(reason) ? new ClearBlocked() : e
    },
  )
  // 옛 orca는 새 세션을 만들어 준다. Pitter는 세션이 그대로인 orca만 안다.
  if (!isObj(r.value) || r.value.state !== 'completed' || r.value.replacementSessionId !== undefined)
    throw badShape(method, r.value, `대화를 비웠다는 답이 아니다: ${JSON.stringify(r.value)?.slice(0, 300)}`)
  return { fence: r.fence }
}

/** 한 번에 올리는 크기. orca의 파일 올리기와 같다. base64 네 글자 묶음에 맞게 3의 배수다. */
const UPLOAD_CHUNK = 384 * 1024

/** 채팅에 붙일 그림을 올리고 그 기기의 경로를 준다. 기기가 `agent-session.attachments.v1`을 알 때만 부른다. */
export async function uploadAgentImage(
  conn: OrcaConnection,
  a: { sessionId: string; name: string; base64: string },
): Promise<string> {
  return upload(conn, a.sessionId, a.name, Buffer.from(a.base64, 'base64'))
}

/**
 * 파일을 그 기기에 올리고, 함께 보낼 글과 그림 경로를 준다. 에이전트가 바로 볼 수 있는 그림은 그림으로,
 * 나머지는 글 끝에 파일 참조로 붙인다. 기기가 `agent-session.attachments.v1`을 알 때만 부른다.
 */
export async function attachAgentFiles(
  conn: OrcaConnection,
  a: { sessionId: string; text: string; files: { name: string; bytes: Buffer }[] },
): Promise<{ text: string; images: string[] }> {
  const images: string[] = []
  const references: string[] = []
  for (const f of a.files) {
    const path = await upload(conn, a.sessionId, f.name, f.bytes)
    if (isInlineImage(f.name)) images.push(path)
    else references.push(fileReference(path))
  }
  return { text: [a.text, references.join('\n')].filter(Boolean).join('\n\n'), images }
}

async function upload(conn: OrcaConnection, sessionId: string, name: string, bytes: Buffer): Promise<string> {
  const text = async (what: string, params: Obj, field: string) => {
    const method = `agentSessionAttachment.${what}`
    const r = await call(conn, method, params)
    const value = r[field]
    if (typeof value !== 'string') throw badShape(method, r, `${field}가 문자열이 아니다`)
    return value
  }
  const start = { sessionId, name, byteLength: bytes.length }
  const uploadId = await text('uploadStart', start, 'uploadId')
  try {
    // 빈 파일도 빈 조각을 한 번 보낸다.
    for (let offset = 0; offset === 0 || offset < bytes.length; offset += UPLOAD_CHUNK)
      await call(conn, 'agentSessionAttachment.uploadAppend', {
        uploadId,
        offset,
        contentBase64: bytes.subarray(offset, offset + UPLOAD_CHUNK).toString('base64'),
      })
    return await text('uploadCommit', { uploadId }, 'path')
  } catch (e) {
    await call(conn, 'agentSessionAttachment.uploadAbort', { uploadId }).catch(() => {})
    throw e
  }
}

/** 정지. 호스트가 대화 정지(conversation-stop.v1)를 알면 대상 turn 없이 보낸다. */
export async function stopAgent(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  how: { turnId?: string; conversationStop: boolean },
): Promise<void> {
  const fields: Obj = !how.conversationStop && how.turnId ? { turnId: how.turnId } : {}
  await mutate(conn, 'agentSession.cancel', sessionId, fence, fields)
}

/** 승인 카드에 답한다. 지문 method는 메서드 이름이 아니라 'agentSession.respondTo:approval'이다. */
export async function respondApproval(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  a: { itemId: string; revision: number; optionId: string },
): Promise<void> {
  await mutate(
    conn,
    'agentSession.respondToApproval',
    sessionId,
    fence,
    { itemId: a.itemId, expectedRevision: a.revision, optionId: a.optionId },
    'agentSession.respondTo:approval',
  )
}

const QUESTION_GONE = ['agent_session_item_revision_stale', 'agent_session_already_resolved']

/**
 * 질문에 답한다. structured는 기기에 `agent-session.question-answers.v1`이 있는지다.
 * 기기는 첫 답만 받는다. 이미 끝난 질문에 다른 답을 하면 QuestionGone이고, 받은 것과 같은 답이면 성공이다.
 * 그래서 보낸 뒤 연결이 끊겨 SendOutcomeUnknown이 나도 사용자가 같은 답을 다시 보낼 수 있다.
 */
export async function respondQuestion(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  a: { itemId: string; revision: number; answers: AgentAnswer[] },
  how: { structured: boolean },
): Promise<void> {
  const [first] = a.answers
  const single = a.answers.length === 1 && first!.optionIds.length === 1 && first!.other === undefined
  if (!how.structured && !single) throw new AnswerUnsupported()
  const method = 'agentSession.respondToQuestion'
  const answer = how.structured ? { answers: a.answers } : { optionId: first!.optionIds[0] }
  const fields = { itemId: a.itemId, expectedRevision: a.revision, ...answer }
  await mutate(conn, method, sessionId, fence, fields, 'agentSession.respondTo:question').catch((e: unknown) => {
    if (e instanceof OrcaRpcError) throw QUESTION_GONE.includes(e.code) ? new QuestionGone() : e
    throw e instanceof UnexpectedOrcaResponse ? e : transportError(method, e)
  })
}

/** 대기 중인 메시지를 지금 보내거나, 빼거나, 고치거나, 옮기거나, 멈춘 대기열을 잇는다. edit의 text는 첨부 참조까지 붙인 글이다. */
export async function changeQueue(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  a: QueueAction,
): Promise<void> {
  const act = async (name: string, fields: Obj): Promise<Obj> => {
    const method = `agentSession.${name}`
    const { value } = await mutate(conn, method, sessionId, fence, fields).catch((e: unknown) => {
      throw e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse ? e : transportError(method, e)
    })
    if (!isObj(value)) throw badShape(method, value, '결과가 객체가 아니다')
    return value
  }
  if (a.op === 'resume') return void (await act('queuedMessagesResume', {}))
  const { messageId } = a
  if (a.op === 'send') return void (await act('queuedMessageSend', { messageId }))
  if (a.op === 'remove') {
    const r = await act('queuedMessageDelete', { messageId })
    if (r.deleted !== true && r.disposition !== 'withdrawn') throw new QueuedGone()
    return
  }
  if (a.op === 'move') {
    const anchor = a.side === 'before' ? { beforeMessageId: a.anchorId } : { afterMessageId: a.anchorId }
    const r = await act('queuedMessageMove', { messageId, ...anchor })
    if (r.status === 'moved' || r.status === 'unchanged') return
    if (r.status === 'stale') throw new QueuedChanged()
    if (r.status === 'gone') throw new QueuedGone()
    throw badShape('agentSession.queuedMessageMove', r, `옮기지 못했다: ${JSON.stringify(r.status)}`)
  }
  const r = await act('queuedMessageUpdate', { messageId, expectedBodyFingerprint: a.version, text: a.text })
  if (r.status === 'updated' || r.status === 'unchanged') return
  if (r.status === 'changed') throw new QueuedChanged()
  if (r.status === 'gone') throw new QueuedGone()
  throw badShape('agentSession.queuedMessageUpdate', r, `고치지 못했다: ${JSON.stringify(r.status)}`)
}

export async function rememberCodexPicks(conn: OrcaConnection, sessionId: string, modelId: string, effort?: string) {
  const picks = [{ modelId, optionId: 'model', value: modelId }]
  if (effort) picks.push({ modelId, optionId: 'effort', value: effort })
  const method = 'settings.mutateNativeChatSessionOptions'
  const result = await call(conn, method, { type: 'apply-picks', agent: 'codex', sessionId, picks }, 8000)
  if (result.ok !== true) throw badShape(method, result, '설정 변경을 확인하지 못했습니다.')
}

export async function setAgentOption(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  key: 'model' | 'effort' | 'permissionMode',
  value: string,
): Promise<void> {
  await mutate(conn, 'agentSession.setOption', sessionId, fence, { key, value }).catch((e: unknown) => {
    const reason = e instanceof OrcaRpcError && isObj(e.data) ? e.data.reason : undefined
    throw reason === 'autoPermissionUnavailable' ? new AutoPermissionUnavailable() : e
  })
}

function parseModels(method: string, raw: unknown): AgentModel[] {
  if (!Array.isArray(raw)) throw badShape(method, raw, 'models가 배열이 아니다')
  return raw.filter(isObj).map((m) => ({
    id: String(m.id),
    label: typeof m.label === 'string' ? m.label : String(m.id),
    isDefault: m.isDefault === true,
    ...(typeof m.defaultEffort === 'string' ? { defaultEffort: m.defaultEffort } : {}),
    efforts: (Array.isArray(m.efforts) ? m.efforts.filter(isObj) : []).map((e) => ({
      value: String(e.value),
      label: typeof e.label === 'string' ? e.label : String(e.value),
    })),
  }))
}

export type AgentOptions = {
  models: AgentModel[]
  current: { model?: string; effort?: string; permissionMode?: string }
}

/** 열린 세션의 모델 선택지와 지금 값. */
export async function agentOptions(conn: OrcaConnection, sessionId: string): Promise<AgentOptions> {
  const r = await call(conn, 'agentSession.options', { sessionId })
  const cur = isObj(r.current) ? r.current : {}
  return {
    models: parseModels('agentSession.options', r.models),
    current: {
      ...(typeof cur.model === 'string' ? { model: cur.model } : {}),
      ...(typeof cur.effort === 'string' ? { effort: cur.effort } : {}),
      ...(typeof cur.permissionMode === 'string' ? { permissionMode: cur.permissionMode } : {}),
    },
  }
}

/** 새 세션 전에 쓰는 모델 목록. orca가 아직 모르면 빈 목록. */
export async function agentModelCatalog(
  conn: OrcaConnection,
  agent: string,
  worktreeId: string,
): Promise<AgentModel[]> {
  const method = 'agentSession.modelCatalog'
  const params = { agent, worktree: `id:${worktreeId}` }
  const first = await call(conn, method, params)
  // 목록을 만들고 있다고 알린 호스트만 기다리기 옵션을 지원한다. 기다리는 중 실패해도 이미 받은 목록은 유지한다.
  if (first.listingInProgress === true) {
    const latest = await call(conn, method, { ...params, waitForListing: true }).catch(() => undefined)
    if (latest && latest.origin !== 'unknown' && latest.models !== undefined) return parseModels(method, latest.models)
  }
  if (first.origin === 'unknown' || first.models === undefined) return []
  return parseModels(method, first.models)
}

/** provider와 메모리만 닫는다(기록은 orca에 남는다). */
export async function closeAgentSession(conn: OrcaConnection, sessionId: string): Promise<void> {
  await call(conn, 'agentSession.close', { sessionId })
}

/** 채팅에 걸려 있는 것. 기기가 알려 주지 않은 값은 null이다(없다는 뜻이 아니다). */
export type AgentLoad = {
  /** 차례가 도는가. 답을 기다리는 차례도 도는 것이다. */
  working: boolean | null
  /** 답을 기다리는 승인과 질문의 수. */
  asks: number | null
  /** 대기 중인 글의 수. */
  queued: number | null
  /** 도는 백그라운드 작업의 수. */
  background: number | null
}

// 이 이름을 밝히지 않으면 orca가 멈출 수 없는 백그라운드 작업을 빼고 준다.
const LOAD_CAPABILITIES = [
  ...AGENT_CLIENT_CAPABILITIES,
  'agent-session.background-task-stop.v1',
  'agent-session.background-task-row-stop.v1',
]

/** 구독하지 않고 채팅에 걸려 있는 것을 한 번 읽는다. */
export async function agentLoad(conn: OrcaConnection, sessionId: string): Promise<AgentLoad> {
  const method = 'agentSession.history'
  const params = { sessionId, direction: 'tail', limit: 1 }
  const response = await callOrcaRaw(conn, method, params, { ...opts, capabilities: LOAD_CAPABILITIES })
  // ok가 false여도 page가 온다(reset). 거절이 아니므로 unwrap을 쓰지 않는다.
  if (!response.ok) throw new OrcaRpcError(method, response.error.code, response.error.message, response.error.data)
  const page = isObj(response.result) ? response.result.page : undefined
  if (!isObj(page)) throw badShape(method, response.result, 'page가 없다')
  return {
    working: typeof page.working === 'boolean' ? page.working : null,
    asks: Array.isArray(page.actionablePromptIds) ? page.actionablePromptIds.length : null,
    queued: parseQueue(method, sessionId, page)?.cards.length ?? null,
    background: backgroundCount(method, page.backgroundTasks),
  }
}

function backgroundCount(method: string, state: unknown): number | null {
  if (state === undefined) return null
  if (state === null) return 0
  if (!isObj(state)) throw badShape(method, state, 'backgroundTasks가 객체가 아니다')
  // 목록이 없거나, 비었는데 빠진 것이 있다고 하면 수를 모른다.
  if (!Array.isArray(state.tasks) || (state.incomplete === true && !state.tasks.length)) return null
  return state.tasks.length
}

/** 오래된 호스트(subscribe-installs-host.v1 없음)에서 기존 세션을 구독하기 전에 세션을 띄워 둔다. */
export async function holdAgentSession(conn: OrcaConnection, sessionId: string, holderId: string): Promise<void> {
  await call(conn, 'agentSession.hold', { sessionId, holderId })
}

/** CLI 이어가기에 쓰는 provider 세션(claude·codex의 세션 id). */
export async function agentProviderSession(
  conn: OrcaConnection,
  sessionId: string,
): Promise<{ key: string; id: string; cwd?: string } | undefined> {
  const response = await callOrcaRaw(conn, 'agentSession.history', { sessionId, direction: 'tail', limit: 1 }, opts)
  if (!response.ok)
    throw new OrcaRpcError('agentSession.history', response.error.code, response.error.message, response.error.data)
  const r = response.result
  const p = isObj(r) && isObj(r.providerSession) ? r.providerSession : undefined
  if (!p || typeof p.id !== 'string') return undefined
  return { key: String(p.key), id: p.id, ...(typeof p.cwd === 'string' ? { cwd: p.cwd } : {}) }
}

export type AgentStatusSink = {
  onSnapshot(sessions: AgentSummary[]): void
  onStatus(session: AgentSummary): void
  onRemoved(sessionIds: string[]): void
  onEnd(why: TerminalEnd): void
}

/** 구독 끝(end·닫힘·오류·모르는 프레임)은 한 번만 알린다. */
function endOnce(method: string, onEnd: (why: TerminalEnd) => void) {
  let ended = false
  const end = (why: TerminalEnd) => {
    if (ended) return
    ended = true
    onEnd(why)
  }
  const base: Omit<RemoteRuntimeTransportCallbacks, 'onResponse'> = {
    onBinary: () => end({ error: `${method}: 바이너리 프레임이 왔다` }),
    onError: (e) => end({ error: `${method}: ${e.code}: ${e.message}` }),
    onClose: (code, reason) => end({ ...(code !== undefined ? { code } : {}), reason: reason ?? '' }),
  }
  return { end, isEnded: () => ended, base }
}

export function createAgentStatusCallbacks(hostId: string, sink: AgentStatusSink): RemoteRuntimeTransportCallbacks {
  const method = 'agentSession.subscribeStatus'
  const e = endOnce(method, sink.onEnd)
  return {
    ...e.base,
    onResponse: (response) => {
      if (e.isEnded()) return
      try {
        const f = unwrap(method, response)
        if (f.type === 'snapshot' && Array.isArray(f.sessions))
          sink.onSnapshot(f.sessions.map((s) => mapAgentSummary(hostId, s)))
        else if (f.type === 'status') sink.onStatus(mapAgentSummary(hostId, f.session))
        else if (f.type === 'removed' && Array.isArray(f.sessionIds)) sink.onRemoved(f.sessionIds.map(String))
        else if (f.type === 'end') e.end({ reason: 'end' })
        else throw badShape(method, f, `모르는 프레임: ${JSON.stringify(f).slice(0, 300)}`)
      } catch (err) {
        e.end({ error: err instanceof Error ? err.message : String(err) })
      }
    },
  }
}

// /clear 이전의 행은 과거 페이지에서 다시 보여 주지 않는다.
function transcriptPage(p: Obj) {
  const raw = Array.isArray(p.items) ? p.items : []
  const clear = raw.findLastIndex(
    (r: unknown) => isObj(r) && isObj(r.body) && r.body.kind === 'status' && !!r.body.contextClear,
  )
  const items = (clear < 0 ? raw : raw.slice(clear)).map(mapAgentItem)
  const first = isObj(p.window) ? p.window.oldest : null
  const older =
    clear < 0 &&
    p.hasOlder === true &&
    isObj(first) &&
    typeof first.epoch === 'string' &&
    first.epoch === p.epoch &&
    typeof first.sequence === 'number' &&
    Number.isSafeInteger(first.sequence) &&
    first.sequence > 0
      ? { epoch: first.epoch, sequence: first.sequence }
      : undefined
  return { items, ...(older ? { older } : {}), ...(clear >= 0 ? { cleared: true as const } : {}) }
}

export async function readToolOutput(conn: OrcaConnection, sessionId: string, itemId: string, revision: number) {
  const method = 'agentSession.item'
  const { item } = await call(conn, method, { sessionId, itemId })
  if (
    !isObj(item) ||
    item.itemId !== itemId ||
    item.revision !== revision ||
    !isObj(item.body) ||
    item.body.kind !== 'tool-call'
  )
    throw badShape(method, item, '도구 실행 기록이 바뀌었다.')
  const output = item.body.output
  if (
    !isObj(output) ||
    typeof output.head !== 'string' ||
    typeof output.truncated !== 'boolean' ||
    typeof output.byteLength !== 'number'
  )
    throw badShape(method, item, '도구 출력이 없다.')
  return { text: output.head, ...(output.truncated ? { totalBytes: output.byteLength } : {}) }
}

// 스킬 검색은 세션을 만들지 않는다. 호스트가 에이전트별로 걸러 준 목록만 사용한다.
export async function workspaceSkills(conn: OrcaConnection, worktreeId: string, agent: string): Promise<AgentCommands> {
  const method = 'skills.discover'
  const r = await call(conn, method, { worktreeId, agent, compact: true }, 10000)
  if (r.compact !== true || !Array.isArray(r.skills))
    throw badShape(method, {}, '에이전트별 스킬 목록을 확인할 수 없다.')
  const commands: AgentCommands['commands'] = []
  const seen = new Set<string>()
  const safe = (value: unknown): value is string =>
    typeof value === 'string' && value.length <= 200 && /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_.:-]*$/u.test(value)
  for (const row of r.skills) {
    if (!isObj(row)) continue
    const folder =
      typeof row.directoryPath === 'string' ? row.directoryPath.split(/[\\/]/).filter(Boolean).at(-1) : undefined
    const name = row.pluginName
      ? safe(row.pluginName) && safe(folder)
        ? row.pluginName + ':' + folder
        : undefined
      : safe(row.name)
        ? row.name
        : folder
    if (!safe(name) || seen.has(name)) continue
    seen.add(name)
    const description =
      typeof row.description === 'string'
        ? row.description
            .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
            .trim()
            .slice(0, 240)
        : ''
    commands.push({ kind: 'skill', name, ...(description ? { description } : {}) })
  }
  return { commands, pending: false }
}

// 웹에는 메뉴에 쓰는 필드만 보내고 호스트의 스킬 경로는 남겨 둔다.
export async function agentCommands(conn: OrcaConnection, sessionId: string): Promise<AgentCommands> {
  const method = 'agentSession.commands'
  const r = await call(conn, method, { sessionId }, 10_000)
  if (r.commands !== undefined && !Array.isArray(r.commands)) throw badShape(method, r, '명령 목록이 배열이 아니다.')
  const commands: AgentCommands['commands'] = []
  for (const row of r.commands ?? []) {
    if (
      !isObj(row) ||
      (row.kind !== 'command' && row.kind !== 'skill') ||
      typeof row.name !== 'string' ||
      !row.name ||
      row.name.length > 256 ||
      /[\s\p{Cc}]/u.test(row.name) ||
      /^[/$]/.test(row.name)
    )
      continue
    const item: AgentCommands['commands'][number] = { kind: row.kind, name: row.name }
    for (const field of ['displayName', 'description', 'argumentHint', 'unavailableReason'] as const) {
      const value = row[field]
      if (typeof value === 'string' && value.trim()) item[field] = value.slice(0, 1024)
    }
    if (row.mcp === true) item.mcp = true
    commands.push(item)
  }
  return { commands, pending: r.commandsPending === true }
}

export async function olderAgentPage(conn: OrcaConnection, sessionId: string, cursor: AgentHistoryCursor) {
  const method = 'agentSession.history'
  const r = await call(conn, method, { sessionId, direction: 'before', cursor, limit: 200 })
  const p = r.page
  if (
    !isObj(p) ||
    p.sessionId !== sessionId ||
    p.epoch !== cursor.epoch ||
    p.direction !== 'before' ||
    !Array.isArray(p.items) ||
    p.items.some(
      (item: unknown) => !isObj(item) || typeof item.sequence !== 'number' || item.sequence >= cursor.sequence,
    )
  )
    throw badShape(method, p, '다른 대화의 기록이거나 요청한 범위를 벗어났다.')
  const page = transcriptPage(p)
  if (page.older && page.older.sequence >= cursor.sequence)
    throw badShape(method, p, '이전 기록의 시작점이 이동하지 않았다.')
  // 그림 경로는 mapAgentItem이 만든 객체를 키로 삼아 보관한다.
  for (const item of page.items as AgentItem[]) item.historical = true
  return page
}

export type AgentPage = {
  startedAt?: number
  older?: AgentHistoryCursor
  items: AgentItem[]
  fence: number
  working: boolean
  turnId?: string
  queue?: QueueState
}
export type AgentBatch = {
  promptSuggestion?: PromptSuggestion | null
  startedAt?: number
  cleared?: true
  items: AgentItem[]
  removed: string[]
  fence?: number
  working?: boolean
  turnId?: string
  contextPercent?: number
  /** 없으면 대기열은 그대로다. */
  queue?: QueueState
}
export type AgentStreamSink = {
  onPage(p: AgentPage): void
  onBatch(b: AgentBatch): void
  onEnd(why: TerminalEnd): void
}

const turnIdOf = (latest: unknown) =>
  isObj(latest) && isObj(latest.turn) && typeof latest.turn.turnId === 'string' ? latest.turn.turnId : undefined

function timing(latest: unknown) {
  if (!isObj(latest) || !isObj(latest.turn) || latest.turn.completedAt !== undefined) return {}
  const at = latest.turn.requestedAt ?? latest.turn.startedAt ?? latest.observedAt
  return typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? { startedAt: at } : {}
}

function suggestion(raw: unknown) {
  if (raw === undefined) return {}
  if (
    isObj(raw) &&
    typeof raw.id === 'string' &&
    raw.id &&
    typeof raw.text === 'string' &&
    raw.text.trim() &&
    raw.text.length <= 16384
  )
    return { promptSuggestion: { id: raw.id, text: raw.text } }
  return { promptSuggestion: null }
}

function contextPercent(usage: unknown): number | undefined {
  if (!isObj(usage) || !isObj(usage.used)) return undefined
  const p = usage.used.percentage
  return typeof p === 'number' ? Math.max(0, Math.round(p)) : undefined
}

export function createAgentStreamCallbacks(sessionId: string, sink: AgentStreamSink): RemoteRuntimeTransportCallbacks {
  const method = 'agentSession.subscribe'
  const e = endOnce(method, sink.onEnd)
  const page = (f: Obj): AgentPage => {
    const p = isObj(f.page) ? f.page : {}
    const turnId = turnIdOf(p.latestTurn)
    const queue = parseQueue(method, sessionId, f) ?? parseQueue(method, sessionId, p)
    return {
      ...transcriptPage(p),
      ...timing(p.latestTurn),
      fence: fenceOf(f, fenceOf(p, 0)),
      working: p.working === true,
      ...(turnId ? { turnId } : {}),
      ...(queue ? { queue } : {}),
    }
  }
  return {
    ...e.base,
    onResponse: (response) => {
      if (e.isEnded()) return
      try {
        const f = unwrap(method, response)
        if (f.type === 'snapshot' || f.type === 'reset') sink.onPage(page(f))
        else if (f.type === 'batch' && isObj(f.batch)) {
          const b = f.batch
          const turnId = turnIdOf(f.latestTurn)
          const pct = contextPercent(f.contextUsage)
          const queue = parseQueue(method, sessionId, f)
          sink.onBatch({
            ...transcriptPage(b),
            ...timing(f.latestTurn),
            ...suggestion(f.promptSuggestion),
            removed: Array.isArray(b.removedItemIds) ? b.removedItemIds.map(String) : [],
            ...(typeof f.fence === 'number' ? { fence: f.fence } : {}),
            ...(typeof f.working === 'boolean' ? { working: f.working } : {}),
            ...(turnId ? { turnId } : {}),
            ...(pct !== undefined ? { contextPercent: pct } : {}),
            ...(queue ? { queue } : {}),
          })
        } else if (f.type === 'end') e.end({ reason: 'end' })
        else throw badShape(method, f, `모르는 프레임: ${JSON.stringify(f).slice(0, 300)}`)
      } catch (err) {
        e.end({ error: err instanceof Error ? err.message : String(err) })
      }
    },
  }
}

/** 기기의 세션 상태 목록을 구독한다. */
export async function subscribeAgentStatus(
  conn: OrcaConnection,
  hostId: string,
  sink: AgentStatusSink,
): Promise<{ close(): void }> {
  ensureClientHome()
  const sub = await orca.subscribeRemoteRuntimeTransport(
    conn,
    'agentSession.subscribeStatus',
    {},
    15_000,
    createAgentStatusCallbacks(hostId, sink),
    { clientCapabilities: AGENT_CLIENT_CAPABILITIES },
  )
  return { close: () => sub.close() }
}

/** 세션 하나의 대화 항목을 구독한다. */
export async function openAgentStream(
  conn: OrcaConnection,
  sessionId: string,
  sink: AgentStreamSink,
  promptSuggestions = false,
): Promise<{ close(): void }> {
  ensureClientHome()
  const sub = await orca.subscribeRemoteRuntimeTransport(
    conn,
    'agentSession.subscribe',
    { sessionId, ...(promptSuggestions ? { capabilities: { promptSuggestions: 1 } } : {}) },
    15_000,
    createAgentStreamCallbacks(sessionId, sink),
    { clientCapabilities: AGENT_CLIENT_CAPABILITIES },
  )
  return { close: () => sub.close() }
}
