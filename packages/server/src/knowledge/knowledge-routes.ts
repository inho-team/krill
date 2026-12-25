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
import { ko } from 'zod/locales'
import { KnowledgeError } from './errors.js'
import type { KnowledgeService } from './knowledge.js'

const AT = '/api/v1/knowledge'
const TOPIC = `${AT}/topics/:topic` as const
const SOURCE = `${TOPIC}/sources/:source` as const

const ok = async (work: Promise<unknown>) => {
  await work
  return { ok: true }
}

/** 0 이상의 정수. 없으면 undefined, 숫자가 아니면 null. */
const position = (s: string | undefined) => (s === undefined ? undefined : /^\d{1,9}$/.test(s) ? Number(s) : null)

/**
 * 화면 API. unlocked는 폰에서만 넘긴다(관리 잠금을 풀었는가). 폰은 읽고 넣고 묻는 것까지 하고,
 * 지우기와 AI 전송, 주제 이름은 잠금을 푼 뒤에 바꾼다. 폴더의 위치는 맥 창에서만 보고 바꾼다.
 */
export function mountKnowledgeRoutes(app: Hono, knowledge: KnowledgeService, unlocked?: (c: Context) => boolean): void {
  const error = ko().localeError
  /** 파일 오류에는 사용자 이름이 든 경로가 있어 그대로 보내지 않는다. */
  const reply = async (c: Context, fn: () => Promise<object>) => {
    try {
      return c.json(await fn())
    } catch (e) {
      if (e instanceof KnowledgeError) return c.json({ code: e.code, message: e.message } satisfies ApiError, e.status)
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        return c.json({ code: 'not_found', message: '파일이 폴더에 없다. 다시 색인한다.' } satisfies ApiError, 404)
      knowledge.failed(e)
      return c.json({ code: 'internal', message: '지식 요청을 처리하지 못했다.' } satisfies ApiError, 500)
    }
  }
  const admin: MiddlewareHandler = async (c, next) => {
    if (!unlocked || unlocked(c)) return next()
    return c.json({ code: 'locked', message: '원격 관리 잠금을 풀어야 한다.' } satisfies ApiError, 403)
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
      return c.json({ code: 'bad_request', message: '자리가 숫자가 아니다.' } satisfies ApiError, 400)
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
 * 원본 파일 내려받기. 주소의 토큰으로만 확인한다(인증 미들웨어 밖). 받은 HTML이나 PDF를 앱의 출처에서
 * 열지 않도록 종류를 알리지 않고 내려받게만 한다.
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
      return c.json({ code: 'not_found', message: '주소가 만료됐거나 파일이 없다.' } satisfies ApiError, 404)
    }
  })
}
