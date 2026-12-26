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
/** Combined size of all held files. Beyond this, no new ones are accepted. */
const HOLD_BYTES = 256 * 1024 * 1024

/** Keeps files uploaded by the screen in memory until the send message arrives. Discarded after one use. */
export class HeldFiles {
  private readonly held = new Map<string, File & { timer: NodeJS.Timeout }>()
  private size = 0

  hold(name: string, bytes: Buffer): HeldFile {
    if (this.size + bytes.length > HOLD_BYTES)
      throw new Error('Too many files are being uploaded. Try again in a moment.')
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
    if (files.some((f) => !f)) throw new Error('The uploaded files have expired. Send them again.')
    if (files.length > ATTACH_MAX_FILES) throw new Error(`You can send up to ${ATTACH_MAX_FILES} files at a time.`)
    if (files.reduce((n, f) => n + f!.bytes.length, 0) > ATTACH_MAX_TOTAL_BYTES)
      throw new Error('The files add up to more than 64 MB.')
    return files as File[]
  }
}

/** Takes one file as the raw body. The name is not logged. */
export function mountFileRoutes(app: Hono, files: HeldFiles): void {
  app.post(
    '/api/v1/files',
    bodyLimit({
      maxSize: ATTACH_MAX_BYTES,
      onError: (c) =>
        c.json({ code: 'bad_request', message: 'A single file can be up to 50 MB.' } satisfies ApiError, 413),
    }),
    async (c) => {
      const name = c.req.query('name')
      if (!name) return c.json({ code: 'bad_request', message: 'A file name is required.' } satisfies ApiError, 400)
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
    throw new Error(
      'orca on this device cannot receive attachments. Update orca on the device, or send without the files.',
    )
}

/** Sends text and files to an open chat. */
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
 * Opens a new chat with its first message. Files can only be uploaded to an existing chat, so with files it first creates an empty chat,
 * uploads, then sends. If it fails partway, it closes the empty chat it created.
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
