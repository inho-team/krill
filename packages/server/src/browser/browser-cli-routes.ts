import { ActionError } from '@pitter/browser'
import {
  BROWSER_WAIT_MAX,
  CliBrowserAct,
  CliBrowserCreate,
  CliBrowserFinish,
  CliBrowserHandoff,
  CliBrowserLogin,
  type ApiError,
  type CliBrowserRun,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import * as z from 'zod'
import { ko } from 'zod/locales'
import type { BrowserAgents } from './browser-agent.js'
import { BROWSER_STATUS } from './browser-routes.js'
import { BrowserError } from './browser-url.js'
import { toApiError } from '../shared/http.js'

/** 쉬는 연결을 중간에서 끊지 않게 빈 줄을 보내는 간격. */
const BEAT_MS = 15_000

const STATUS: Partial<Record<ActionError['code'], 400 | 404 | 409>> = {
  bad_request: 400,
  not_found: 404,
  page_closed: 404,
}

/** `pitter browser`가 부르는 경로. 명령 토큰 확인이 끝난 앱에 붙인다. */
export function mountBrowserCliRoutes(cli: Hono, agents: BrowserAgents): void {
  const error = ko().localeError
  const reply = async (c: Context, fn: () => object | Promise<object>) => {
    try {
      return c.json(await fn())
    } catch (e) {
      if (e instanceof BrowserError)
        return c.json({ code: e.code, message: e.message } satisfies ApiError, BROWSER_STATUS[e.code])
      if (e instanceof ActionError)
        return c.json({ code: e.code, message: e.message } satisfies ApiError, STATUS[e.code] ?? 409)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  const read = async <T>(c: Context, schema: z.ZodType<T>, fn: (v: T) => object | Promise<object>) => {
    const body = schema.safeParse(await c.req.json().catch(() => null), { error })
    if (body.success) return reply(c, () => fn(body.data))
    const message = body.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
    return c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  }

  cli.get('/browser/spaces', (c) =>
    reply(c, () => ({ spaces: agents.list({ ticket: c.req.query('ticket'), me: c.req.query('me') }) })),
  )
  cli.post('/browser/spaces', (c) => read(c, CliBrowserCreate, (v) => ({ space: agents.create(v) })))
  cli.post('/browser/spaces/:id/finish', (c) =>
    read(c, CliBrowserFinish, async ({ keep }) => {
      await (keep ? agents.keep(c.req.param('id')) : agents.end(c.req.param('id')))
      return { ok: true }
    }),
  )
  // 승인하고 돌려주는 경로는 여기에 없다. Pitter 화면에서만 한다.
  cli.post('/browser/spaces/:id/login', (c) =>
    read(c, CliBrowserLogin, (v) => ({ space: agents.login(c.req.param('id'), v.site) })),
  )
  cli.post('/browser/spaces/:id/handoff', (c) =>
    read(c, CliBrowserHandoff, (v) => ({ space: agents.handoff(c.req.param('id'), v.reason) })),
  )
  cli.get('/browser/spaces/:id/wait', (c) => {
    const s = Number(c.req.query('timeout'))
    if (!Number.isInteger(s) || s < 0 || s > BROWSER_WAIT_MAX)
      return c.json({ code: 'bad_request', message: `timeout은 0~${BROWSER_WAIT_MAX}초다.` } satisfies ApiError, 400)
    return reply(c, () => agents.wait(c.req.param('id'), s * 1000, c.req.raw.signal))
  })
  // 연결이 살아 있는 동안이 실행이다. 명령이 강제로 꺼져도 공간이 잠긴 채 남지 않는다.
  cli.post('/browser/spaces/:id/runs', async (c) => {
    let run
    try {
      run = agents.start(c.req.param('id'))
    } catch (e) {
      return reply(c, () => Promise.reject(e))
    }
    const { id, end } = run
    const first: CliBrowserRun = { runId: id, space: agents.space(run.spaceId) }
    let beat: NodeJS.Timeout | undefined
    const stop = () => {
      clearInterval(beat)
      end()
    }
    const text = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start: (out) => {
        out.enqueue(text.encode(`${JSON.stringify(first)}\n`))
        beat = setInterval(() => out.enqueue(text.encode('\n')), BEAT_MS)
      },
      cancel: stop,
    })
    c.req.raw.signal.addEventListener('abort', stop)
    return c.body(body, 200, { 'content-type': 'application/x-ndjson' })
  })
  cli.post('/browser/runs/:runId/actions', (c) => read(c, CliBrowserAct, (v) => agents.act(c.req.param('runId'), v)))
}
