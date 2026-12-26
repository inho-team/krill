import { withoutCalls, type AgentQueue, type QueuedMessage } from '@pitter/protocol'
import { fileName, splitReferences } from './agent-files.js'
import { badShape } from './agent-items.js'
import { orca } from './orca-runtime.js'

// Converts the messages orca holds on the device (the queue) into the Pitter format.

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** tail is the attachment references that are not shown on screen; they are re-attached as is when the text is edited. Info on targets mentioned with @ is rebuilt from the edited text. Only the server knows it. */
export type QueuedCard = QueuedMessage & { tail: string }
export type QueueState = { cards: QueuedCard[]; paused: boolean }

export const publicQueue = (q: QueueState): AgentQueue => ({
  messages: q.cards.map(({ tail: _tail, ...m }) => m),
  paused: q.paused,
})

function mapCard(method: string, sessionId: string, raw: unknown): QueuedCard & { position: number } {
  if (!isObj(raw) || typeof raw.messageId !== 'string' || !isObj(raw.body) || !Array.isArray(raw.body.blocks))
    throw badShape(method, raw, 'A queued message has no messageId or body.blocks')
  if (raw.state !== 'waiting' && raw.state !== 'returned')
    throw badShape(method, raw, `Unknown queue state: ${JSON.stringify(raw.state)}`)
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
    // Same condition as orca's queuedMessageEditableText.
    editable: plain && !body.command && body.origin !== 'automation-run',
    tail: full.slice(said.text.length),
  }
}

/** The queue in a frame. undefined if the field is missing (unchanged); null and [] mean an empty queue. */
export function parseQueue(method: string, sessionId: string, frame: Obj): QueueState | undefined {
  const list = frame.queuedMessages
  if (list === undefined) return undefined
  if (list !== null && !Array.isArray(list)) throw badShape(method, list, 'queuedMessages is not an array')
  const cards = (list ?? []).map((c) => mapCard(method, sessionId, c)).sort((a, b) => a.position - b.position)
  return { cards: cards.map(({ position: _position, ...c }) => c), paused: !!frame.queuePause }
}
