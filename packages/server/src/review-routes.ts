import { NoteInput, NotePatch, SendToAgent, type ApiError, type SentToAgent } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { startSession } from './agent-files.js'
import type { AgentRelay } from './agent-relay.js'
import { settled } from './cli-messages.js'
import type { HostsService } from './hosts-service.js'
import { toApiError } from './http.js'
import { NoteNotFound, TooManyNotes, type NotesService } from './notes.js'
import type { OrcaDeps } from './orca-deps.js'

class BadRequest extends Error {}

export type ReviewDeps = { hosts: HostsService; notes: NotesService; agents: AgentRelay; deps: OrcaDeps }

/** 검토 REST: 줄 메모와 에이전트에게 보내기. 맥 창과 폰이 함께 쓴다. */
export function mountReviewRoutes(app: Hono, { hosts, notes, agents, deps }: ReviewDeps): void {
  const run = async (c: Context, fn: () => unknown) => {
    try {
      return c.json((await fn()) as object)
    } catch (e) {
      const refuse = (status: 400 | 404, code: ApiError['code']) =>
        c.json({ code, message: (e as Error).message } satisfies ApiError, status)
      if (e instanceof BadRequest) return refuse(400, 'bad_request')
      if (e instanceof TooManyNotes) return refuse(400, 'limit_reached')
      if (e instanceof NoteNotFound) return refuse(404, 'not_found')
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    const r = schema.safeParse(await c.req.json().catch(() => null))
    if (!r.success) throw new BadRequest(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
    return r.data
  }
  app.post('/api/v1/notes', (c) =>
    run(c, async () => {
      const input = await body(c, NoteInput)
      if (!hosts.summaries().some((h) => h.id === input.hostId)) throw new BadRequest('모르는 기기다.')
      return notes.create(input)
    }),
  )
  app.patch('/api/v1/notes/:id', (c) =>
    run(c, async () => notes.edit(c.req.param('id'), (await body(c, NotePatch)).text)),
  )
  app.delete('/api/v1/notes/:id', (c) => run(c, () => notes.delete(c.req.param('id'))))

  app.post('/api/v1/hosts/:id/agent-message', (c) =>
    run(c, async (): Promise<SentToAgent> => {
      const a = await body(c, SendToAgent)
      const hostId = c.req.param('id')
      const conn = hosts.connection(hostId)
      let sessionId: string
      if ('sessionId' in a.to) {
        sessionId = a.to.sessionId
        await agents.send(hostId, sessionId, a.text, [], true).catch((e: unknown) => {
          throw settled('agentSession.send', e)
        })
      } else {
        const target = { conn, hostId, capabilities: hosts.capabilities(hostId) }
        const first = { worktreeId: a.worktree, agent: a.to.agent, text: a.text }
        const made = await startSession(deps, target, first, []).catch((e: unknown) => {
          throw settled('agentSession.create', e)
        })
        sessionId = made.sessionId
        agents.setFence(hostId, sessionId, made.fence)
      }
      notes.markSent(a.notes)
      return { sessionId }
    }),
  )
}
