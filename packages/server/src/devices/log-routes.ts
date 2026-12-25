import { LogRequest, type ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import { BadDeviceId } from './device-errors.js'
import { toApiError } from '../shared/http.js'
import { LogError, type LogService } from './logs.js'

/**
 * 로그 탭이 최근 줄을 읽는다. 로그에는 비밀이 섞일 수 있다.
 * phone: 외부 포트에 붙인다(등록한 폰, 사용자 결정 2026-12-25). 폰에는 내 브라우저 탭이 없으므로 그 로그는 주지 않는다.
 */
export function mountLogRoutes(app: Hono, logs: LogService, { phone = false }: { phone?: boolean } = {}): void {
  app.post('/api/v1/logs/read', async (c) => {
    const body = LogRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '로그 출처가 필요하다.' } satisfies ApiError, 400)
    if (phone && body.data.source.kind === 'page')
      return c.json(
        { code: 'bad_request', message: '폰에서는 내 브라우저 탭의 로그를 읽지 않는다.' } satisfies ApiError,
        400,
      )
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
