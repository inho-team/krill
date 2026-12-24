import { LogRequest, type ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import { BadDeviceId } from './devices.js'
import { toApiError } from './http.js'
import { LogError, type LogService } from './logs.js'

/** 로그 탭이 최근 줄을 읽는다. 비밀이 섞일 수 있어 이 컴퓨터의 창이 쓰는 포트에만 붙인다. */
export function mountLogRoutes(app: Hono, logs: LogService): void {
  app.post('/api/v1/logs/read', async (c) => {
    const body = LogRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '로그 출처가 필요하다.' } satisfies ApiError, 400)
    try {
      return c.json(await logs.read(body.data))
    } catch (e) {
      if (e instanceof BadDeviceId) return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
      if (e instanceof LogError) return c.json({ code: 'log_unavailable', message: e.message } satisfies ApiError, 409)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
}
