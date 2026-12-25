import { safeName } from '../shared/safe-name.js'
import { randomUUID } from 'node:crypto'
import {
  ATTACH_MAX_BYTES,
  ATTACH_MAX_FILES,
  ATTACH_MAX_TOTAL_BYTES,
  type ApiError,
  type HeldFile,
  type PermissionMode,
} from '@pitter/protocol'
import type { OrcaConnection } from '@pitter/orca-client'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AgentRelay } from './agent-relay.js'
import type { OrcaDeps } from '../orca/orca-deps.js'

type File = { name: string; bytes: Buffer }
const HOLD_MS = 10 * 60_000
/** 맡은 파일 모두를 합친 크기. 넘으면 새로 받지 않는다. */
const HOLD_BYTES = 256 * 1024 * 1024

/** 화면이 올린 파일을 보내기 메시지가 올 때까지 메모리에 둔다. 한 번 쓰면 버린다. */
export class HeldFiles {
  private readonly held = new Map<string, File & { timer: NodeJS.Timeout }>()
  private size = 0

  hold(name: string, bytes: Buffer): HeldFile {
    if (this.size + bytes.length > HOLD_BYTES) throw new Error('올리는 파일이 너무 많다. 잠시 뒤 다시 한다.')
    const id = randomUUID()
    const timer = setTimeout(() => this.drop(id), HOLD_MS)
    timer.unref()
    this.held.set(id, { name: safeName(name), bytes, timer })
    this.size += bytes.length
    return { id }
  }

  private drop(id: string): File | undefined {
    const f = this.held.get(id)
    if (!f) return undefined
    clearTimeout(f.timer)
    this.held.delete(id)
    this.size -= f.bytes.length
    return { name: f.name, bytes: f.bytes }
  }

  take(ids: readonly string[] = []): File[] {
    const files = ids.map((id) => this.drop(id))
    if (files.some((f) => !f)) throw new Error('올린 파일이 만료됐다. 다시 보낸다.')
    if (files.length > ATTACH_MAX_FILES) throw new Error(`파일은 한 번에 ${ATTACH_MAX_FILES}개까지 보낸다.`)
    if (files.reduce((n, f) => n + f!.bytes.length, 0) > ATTACH_MAX_TOTAL_BYTES)
      throw new Error('파일이 모두 합쳐 64MB를 넘는다.')
    return files as File[]
  }
}

/** 파일 하나를 본문 그대로 받는다. 로그에 이름을 남기지 않는다. */
export function mountFileRoutes(app: Hono, files: HeldFiles): void {
  app.post(
    '/api/v1/files',
    bodyLimit({
      maxSize: ATTACH_MAX_BYTES,
      onError: (c) => c.json({ code: 'bad_request', message: '파일 하나는 50MB까지다.' } satisfies ApiError, 413),
    }),
    async (c) => {
      const name = c.req.query('name')
      if (!name) return c.json({ code: 'bad_request', message: '파일 이름이 필요하다.' } satisfies ApiError, 400)
      try {
        return c.json(files.hold(name, Buffer.from(await c.req.arrayBuffer())))
      } catch (e) {
        return c.json({ code: 'limit_reached', message: (e as Error).message } satisfies ApiError, 400)
      }
    },
  )
}

type Target = { conn: OrcaConnection; hostId: string; capabilities: readonly string[] }
type Deps = Pick<
  OrcaDeps,
  'attachAgentFiles' | 'createAgentSession' | 'createEmptyAgentSession' | 'closeAgentSession' | 'sendAgentMessage'
>

function requireAttachments(t: Target): void {
  if (!t.capabilities.includes('agent-session.attachments.v1'))
    throw new Error('이 기기의 orca는 첨부 파일을 받지 못한다. 기기의 orca를 업데이트하거나 파일을 빼고 보낸다.')
}

/** 열린 채팅에 글과 파일을 보낸다. */
export async function sendWithFiles(
  deps: Deps,
  agents: AgentRelay,
  t: Target,
  sessionId: string,
  text: string,
  files: File[],
  queue = true,
): Promise<void> {
  if (!files.length) return agents.send(t.hostId, sessionId, text, [], queue)
  requireAttachments(t)
  const said = await deps.attachAgentFiles(t.conn, { sessionId, text, files })
  await agents.send(t.hostId, sessionId, said.text, said.images, queue)
}

/**
 * 새 채팅을 첫 메시지와 함께 연다. 파일은 있는 채팅에만 올릴 수 있어서, 파일이 있으면 빈 채팅을 먼저 만들고
 * 올린 뒤 보낸다. 중간에 실패하면 만든 빈 채팅을 닫는다.
 */
export async function startSession(
  deps: Deps,
  t: Target,
  a: {
    worktreeId: string
    agent: string
    text: string
    model?: string
    effort?: string
    permissionMode?: PermissionMode
  },
  files: File[],
): Promise<{ sessionId: string; fence: number }> {
  if (!files.length) return deps.createAgentSession(t.conn, a)
  requireAttachments(t)
  const { text, ...picks } = a
  const sessionId = `krill-${randomUUID()}`
  await deps.createEmptyAgentSession(t.conn, { sessionId, ...picks })
  try {
    const said = await deps.attachAgentFiles(t.conn, { sessionId, text, files })
    const { fence } = await deps.sendAgentMessage(t.conn, sessionId, 0, said.text, said.images)
    return { sessionId, fence }
  } catch (e) {
    await deps.closeAgentSession(t.conn, sessionId).catch(() => undefined)
    throw e
  }
}
