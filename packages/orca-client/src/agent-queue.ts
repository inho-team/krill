import { withoutCalls, type AgentQueue, type QueuedMessage } from '@pitter/protocol'
import { fileName, splitReferences } from './agent-files.js'
import { badShape } from './agent-items.js'
import { orca } from './orca-runtime.js'

// orca가 기기에 맡아 둔 메시지(대기열)를 Pitter 형식으로 바꾼다.

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** tail은 화면에 보이지 않는 첨부 참조다. 글을 고칠 때 그대로 다시 붙인다. @로 부른 대상의 정보는 고친 글로 새로 만든다. 서버만 안다. */
export type QueuedCard = QueuedMessage & { tail: string }
export type QueueState = { cards: QueuedCard[]; paused: boolean }

export const publicQueue = (q: QueueState): AgentQueue => ({
  messages: q.cards.map(({ tail: _tail, ...m }) => m),
  paused: q.paused,
})

function mapCard(method: string, sessionId: string, raw: unknown): QueuedCard & { position: number } {
  if (!isObj(raw) || typeof raw.messageId !== 'string' || !isObj(raw.body) || !Array.isArray(raw.body.blocks))
    throw badShape(method, raw, '대기 중인 메시지에 messageId·body.blocks가 없다')
  if (raw.state !== 'waiting' && raw.state !== 'returned')
    throw badShape(method, raw, `모르는 대기 상태: ${JSON.stringify(raw.state)}`)
  const body = raw.body
  const blocks = raw.body.blocks.filter(isObj)
  const full = blocks.flatMap((b) => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n')
  const said = splitReferences(full)
  const images = blocks.filter((b) => b.type === 'image-ref')
  const files = [...images.map((b) => fileName(typeof b.path === 'string' ? b.path : 'image')), ...said.files]
  const plain = blocks.every((b) => b.type === 'text' || b.type === 'image-ref')
  return {
    id: raw.messageId,
    position: typeof raw.position === 'number' ? raw.position : 0,
    text: withoutCalls(said.text),
    ...(files.length ? { files } : {}),
    version: orca.agentSessionSendBodyFingerprint(sessionId, body),
    state: raw.state,
    held: raw.paused === true || raw.pausedReason !== undefined,
    ...(body.command !== undefined ? { command: true } : {}),
    ...(body.origin === 'automation-run' ? { automationRun: true } : {}),
    ...(typeof raw.targetAgent === 'string' ? { targetAgent: raw.targetAgent } : {}),
    // orca의 queuedMessageEditableText와 같은 조건이다.
    editable: plain && !body.command && body.origin !== 'automation-run',
    tail: full.slice(said.text.length),
  }
}

/** 프레임의 대기열. 칸이 없으면 undefined(바뀌지 않음), null과 []는 빈 대기열이다. */
export function parseQueue(method: string, sessionId: string, frame: Obj): QueueState | undefined {
  const list = frame.queuedMessages
  if (list === undefined) return undefined
  if (list !== null && !Array.isArray(list)) throw badShape(method, list, 'queuedMessages가 배열이 아니다')
  const cards = (list ?? []).map((c) => mapCard(method, sessionId, c)).sort((a, b) => a.position - b.position)
  return { cards: cards.map(({ position: _position, ...c }) => c), paused: !!frame.queuePause }
}
