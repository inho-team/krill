import { DictationChunk, DictationHandle, DictationStart, SpeechModelPick, type ApiError } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

/** 음성 입력. 소리는 그 기기의 orca로 넘기기만 하고, 소리와 받아쓴 글을 저장하거나 로그에 남기지 않는다. */
export function mountSpeechRoutes(app: Hono, hosts: HostsService): void {
  const path = (p: string) => `/api/v1/hosts/:id/speech${p}`
  const lang = (c: Context) => (c.req.query('lang') === 'en' ? 'en' : 'ko')
  const reply = async (c: Context, fn: () => Promise<object | void>) => {
    c.header('cache-control', 'no-store')
    try {
      return c.json((await fn()) ?? { ok: true })
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  type Speech = ReturnType<HostsService['speechFor']>
  const on = <T>(p: string, schema: z.ZodType<T>, fn: (s: Speech, q: T, c: Context) => Promise<object | void>) =>
    app.post(path(p), async (c) => {
      const q = schema.safeParse(await c.req.json().catch(() => null))
      if (!q.success)
        return c.json({ code: 'bad_request', message: '음성 요청의 모양이 다르다.' } satisfies ApiError, 400)
      return reply(c, async () => fn(hosts.speechFor(c.req.param('id')!), q.data, c))
    })

  app.get(path(''), (c) =>
    reply(c, async () => {
      const { conn, speech } = hosts.speechFor(c.req.param('id')!)
      return speech.setup(conn, lang(c))
    }),
  )
  on('/use', SpeechModelPick, ({ conn, speech }, q, c) => speech.use(conn, q.modelId, lang(c)))
  on('/download', SpeechModelPick, ({ conn, speech }, q) => speech.download(conn, q.modelId))
  on('/start', DictationStart, ({ conn, speech }, q) => speech.start(conn, q))
  on('/chunk', DictationChunk, ({ conn, speech }, q) => speech.chunk(conn, q))
  on('/finish', DictationHandle, ({ conn, speech }, q) => speech.finish(conn, q.id))
  on('/cancel', DictationHandle, ({ conn, speech }, q) => speech.cancel(conn, q.id))
}
