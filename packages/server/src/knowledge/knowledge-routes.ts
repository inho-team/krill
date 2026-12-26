import {
  KnowledgeAsk,
  KnowledgeFolderPatch,
  KnowledgeSearch,
  KnowledgeSourceAdd,
  KnowledgeSourcePatch,
  KnowledgeTopicCreate,
  KnowledgeTopicPatch,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import type * as z from 'zod'
import { en } from 'zod/locales'
import { KnowledgeError } from './errors.js'
import type { KnowledgeService } from './knowledge.js'

const AT = '/api/v1/knowledge'
const TOPIC = `${AT}/topics/:topic` as const
const SOURCE = `${TOPIC}/sources/:source` as const

const ok = async (work: Promise<unknown>) => {
  await work
  return { ok: true }
}

/** An integer of 0 or more. undefined if missing, null if it is not a number. */
const position = (s: string | undefined) => (s === undefined ? undefined : /^\d{1,9}$/.test(s) ? Number(s) : null)

/**
 * Screen API. unlocked is passed only for phones (whether the admin lock was opened). Phones can read, add and ask;
 * deleting, sending to AI and topic names change only after opening the lock. The folder's location is seen and changed only on the Mac window.
 */
export function mountKnowledgeRoutes(app: Hono, knowledge: KnowledgeService, unlocked?: (c: Context) => boolean): void {
  const error = en().localeError
  /** File errors contain a path with the user name, so they are not sent as is. */
  const reply = async (c: Context, fn: () => Promise<object>) => {
    try {
      return c.json(await fn())
    } catch (e) {
      if (e instanceof KnowledgeError) return c.json({ code: e.code, message: e.message } satisfies ApiError, e.status)
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        return c.json(
          { code: 'not_found', message: 'The file is not in the folder. Index again.' } satisfies ApiError,
          404,
        )
      knowledge.failed(e)
      return c.json({ code: 'internal', message: 'Could not process the knowledge request.' } satisfies ApiError, 500)
    }
  }
  const admin: MiddlewareHandler = async (c, next) => {
    if (!unlocked || unlocked(c)) return next()
    return c.json({ code: 'locked', message: 'The remote admin lock must be opened.' } satisfies ApiError, 403)
  }
  const body = async <T>(c: Context, schema: z.ZodType<T>, fn: (q: T) => Promise<object>) => {
    const q = schema.safeParse(await c.req.json().catch(() => null), { error })
    if (q.success) return reply(c, () => fn(q.data))
    const message = q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
    return c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  }

  app.get(AT, (c) =>
    reply(c, async () => {
      const { dir, ...rest } = await knowledge.snapshot()
      return unlocked ? rest : { ...rest, dir }
    }),
  )
  if (!unlocked) app.put(`${AT}/folder`, (c) => body(c, KnowledgeFolderPatch, (q) => ok(knowledge.move(q.dir))))
  app.post(`${AT}/reindex`, (c) => reply(c, () => ok(knowledge.reindex())))
  app.post(`${AT}/search`, (c) => body(c, KnowledgeSearch, async (q) => ({ hits: await knowledge.search(q) })))

  app.post(`${AT}/topics`, (c) =>
    body(c, KnowledgeTopicCreate, async (q) => ({ topic: await knowledge.createTopic(q) })),
  )
  app.patch(TOPIC, admin, (c) =>
    body(c, KnowledgeTopicPatch, async (q) => ({ topic: await knowledge.updateTopic(c.req.param('topic'), q) })),
  )
  app.delete(TOPIC, admin, (c) => reply(c, () => ok(knowledge.removeTopic(c.req.param('topic')))))

  app.get(`${TOPIC}/sources`, (c) => reply(c, async () => ({ sources: await knowledge.sources(c.req.param('topic')) })))
  app.post(`${TOPIC}/sources`, (c) => body(c, KnowledgeSourceAdd, (q) => knowledge.add(c.req.param('topic'), q)))
  app.get(SOURCE, (c) =>
    reply(c, async () => ({ source: await knowledge.source(c.req.param('topic'), c.req.param('source')) })),
  )
  app.patch(SOURCE, admin, (c) =>
    body(c, KnowledgeSourcePatch, async (q) => ({
      source: await knowledge.setAi(c.req.param('topic'), c.req.param('source'), q.ai),
    })),
  )
  app.delete(SOURCE, admin, (c) => reply(c, () => ok(knowledge.remove(c.req.param('topic'), c.req.param('source')))))
  app.get(`${SOURCE}/text`, (c) => {
    const start = position(c.req.query('start'))
    const end = position(c.req.query('end'))
    if (start === null || end === null)
      return c.json({ code: 'bad_request', message: 'The position is not a number.' } satisfies ApiError, 400)
    return reply(c, () => knowledge.text(c.req.param('topic'), c.req.param('source'), start ?? 0, end))
  })
  app.post(`${SOURCE}/link`, (c) => reply(c, () => knowledge.link(c.req.param('topic'), c.req.param('source'))))

  app.post(`${AT}/ask`, (c) => body(c, KnowledgeAsk, async (q) => ({ answer: await knowledge.ask(q) })))
  app.get(`${TOPIC}/answers`, (c) => reply(c, async () => ({ answers: await knowledge.answers(c.req.param('topic')) })))
  app.get(`${AT}/answers/:id`, (c) => reply(c, async () => ({ answer: await knowledge.answer(c.req.param('id')) })))
  app.post(`${AT}/answers/:id/cancel`, (c) =>
    reply(c, async () => ({ answer: await knowledge.cancel(c.req.param('id')) })),
  )
}

/**
 * Downloads an original file. Checked only by the token in the address (outside the auth middleware). So that a received HTML or PDF
 * does not open in the app's origin, its type is not given and it can only be downloaded.
 */
export function mountKnowledgeFileRoute(app: Hono, knowledge: KnowledgeService): void {
  app.get('/knowledge-file/:token', async (c) => {
    try {
      const { name, bytes } = await knowledge.linked(c.req.param('token'))
      const safe = encodeURIComponent(name.toWellFormed()).replace(
        /['()*]/g,
        (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`,
      )
      return new Response(new Uint8Array(bytes), {
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename*=UTF-8''${safe}`,
          'content-security-policy': "sandbox; default-src 'none'",
          'x-content-type-options': 'nosniff',
          'cache-control': 'private, no-store',
        },
      })
    } catch {
      return c.json(
        { code: 'not_found', message: 'The address expired or the file does not exist.' } satisfies ApiError,
        404,
      )
    }
  })
}
