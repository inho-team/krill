import {
  CliComputerAct,
  CliComputerLook,
  CliComputerTarget,
  CliComputerUse,
  CliComputerWait,
  ComputerAnswer,
  ComputerStop,
  HostComputerEnable,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import * as z from 'zod'
import { ko } from 'zod/locales'
import type { CliCaller } from '../callers/cli-caller.js'
import { LookupError } from '../shared/errors.js'
import type { ComputerControl } from './computer-control.js'
import { ComputerRefused, type ComputerLinks } from './computer-links.js'
import { toApiError } from '../shared/http.js'

const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies ApiError, 400)

/** `pitter computer`가 부르는 경로. 명령 토큰 확인과 LookupError 변환을 하는 앱에 붙인다. */
export function mountComputerCliRoutes(cli: Hono, computer: ComputerControl): void {
  const error = ko().localeError
  const on = <T>(
    path: string,
    schema: z.ZodType<T>,
    fn: (q: T, caller: CliCaller, signal: AbortSignal) => Promise<object>,
  ) =>
    cli.post(`/computer/${path}`, async (c) => {
      const q = schema.safeParse(await c.req.json().catch(() => null), { error })
      if (!q.success)
        return bad(c, q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; '))
      return c.json(await fn(q.data, c.get('caller' as never) as CliCaller, c.req.raw.signal))
    })
  on('apps', CliComputerTarget.omit({ app: true }), (q, by) => computer.apps(q, by))
  on('use', CliComputerUse, (q, by, signal) => computer.use(q, by, signal))
  on('open', CliComputerTarget, (q, by) => computer.open(q, by))
  on('windows', CliComputerTarget, (q, by) => computer.windows(q, by))
  on('read', CliComputerLook, (q, by) => computer.read(q, by))
  on('wait', CliComputerWait, (q, by, signal) => computer.wait(q, by, signal))
  on('act', CliComputerAct, (q, by, signal) => computer.act(q, by, signal))
}

const reply = async (c: Context, fn: () => object | void | Promise<object | void>) => {
  try {
    return c.json((await fn()) ?? { ok: true })
  } catch (e) {
    if (e instanceof LookupError && e.status === 404)
      return c.json({ code: 'not_found', message: e.message } satisfies ApiError, 404)
    if (e instanceof LookupError && e.status === 403)
      return c.json({ code: 'forbidden', message: e.message } satisfies ApiError, 403)
    if (e instanceof ComputerRefused) return c.json({ code: e.code, message: e.message } satisfies ApiError, 400)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
}

/** 화면 API: 카드에 답하기, 멈춤, 거절을 허용으로 바꾸기. 폰에도 있다. 바뀐 목록은 WebSocket으로 간다. */
export function mountComputerRoutes(app: Hono, computer: ComputerControl): void {
  app.post('/api/v1/computer/asks/:id/answer', async (c) => {
    const q = ComputerAnswer.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return bad(c, '답이 필요하다.')
    return reply(c, () => computer.answer(c.req.param('id'), q.data.allow))
  })
  app.post('/api/v1/computer/uses/:id/permit', (c) => reply(c, () => computer.permit(c.req.param('id'))))
  app.post('/api/v1/computer/stop', async (c) => {
    const q = ComputerStop.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return bad(c, '멈출 채팅이 필요하다.')
    return reply(c, () => computer.stop(q.data))
  })
}

/** 기기의 앱 조작 설정은 관리 API에만 등록한다. */
export function mountComputerSettingRoutes(app: Hono, links: ComputerLinks): void {
  const path = '/api/v1/hosts/:id/computer'
  app.get(path, (c) => reply(c, () => links.status(c.req.param('id'))))
  app.post(path, async (c) => {
    const q = HostComputerEnable.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return bad(c, '페어링 코드가 맞지 않다.')
    return reply(c, () => links.enable(c.req.param('id'), q.data.code))
  })
  app.delete(path, (c) => reply(c, () => links.disable(c.req.param('id'))))
}
