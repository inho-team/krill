import { timingSafeEqual } from 'node:crypto'
import { OrcaRpcError, UnexpectedOrcaResponse } from '@krill/orca-client'
import { AddHostRequest, type ApiError } from '@krill/protocol'
import { Hono } from 'hono'
import { HostNotFound, type HostsService } from './hosts-service.js'

export function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function tokenFrom(header: string | undefined, cookie: string | undefined): string | undefined {
  if (header?.startsWith('Bearer ')) return header.slice(7)
  const m = cookie?.match(/(?:^|;\s*)krill_session=([^;]+)/)
  return m?.[1]
}

/** 오류를 화면용 ApiError로 바꾼다. 페어링 코드 같은 입력값은 담지 않는다. */
export function toApiError(e: unknown): { status: 400 | 404 | 502 | 500; body: ApiError } {
  if (e instanceof HostNotFound) return { status: 404, body: { code: 'host_not_found', message: e.message } }
  if (e instanceof UnexpectedOrcaResponse)
    return { status: 502, body: { code: 'orca_unexpected_response', message: e.message, orcaMethod: e.method } }
  if (e instanceof OrcaRpcError)
    return { status: 502, body: { code: 'orca_error', message: e.message, orcaMethod: e.method } }
  return { status: 500, body: { code: 'internal', message: e instanceof Error ? e.message : String(e) } }
}

export function createApi(hosts: HostsService, sessionToken: string, log: (line: string) => void): Hono {
  const app = new Hono()
  app.use('/api/*', async (c, next) => {
    if (!sameToken(tokenFrom(c.req.header('authorization'), c.req.header('cookie')), sessionToken)) {
      return c.json({ code: 'unauthorized', message: '세션 토큰이 필요하다.' } satisfies ApiError, 401)
    }
    await next()
  })
  app.get('/api/v1/hosts', (c) => c.json(hosts.summaries()))
  app.post('/api/v1/hosts', async (c) => {
    const body = AddHostRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '이름과 페어링 코드가 필요하다.' } satisfies ApiError, 400)
    try {
      return c.json(await hosts.addFromCode(body.data.name, body.data.pairingCode))
    } catch (e) {
      // 페어링 실패 이유만 남긴다. 코드는 로그·응답에 넣지 않는다.
      const reason = (e instanceof Error ? e.message : String(e)).replaceAll(body.data.pairingCode, '<code>')
      log(`페어링 실패: ${body.data.name}: ${reason}`)
      return c.json({ code: 'pairing_failed', message: reason } satisfies ApiError, 400)
    }
  })
  app.post('/api/v1/hosts/local', async (c) => {
    const name = ((await c.req.json().catch(() => ({}))) as { name?: string }).name?.trim() || 'This Mac'
    try {
      return c.json(await hosts.addLocal(name))
    } catch (e) {
      log(`이 컴퓨터 연결 실패: ${(e as Error).message}`)
      return c.json({ code: 'pairing_failed', message: (e as Error).message } satisfies ApiError, 400)
    }
  })
  app.delete('/api/v1/hosts/:id', (c) => {
    try {
      hosts.remove(c.req.param('id'))
      return c.json({
        ok: true,
        note: 'orca 쪽 페어링은 그 기기에서 `orca pair devices`·`orca pair revoke <id>`로 해제한다.',
      })
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.get('/api/v1/hosts/:id/tree', async (c) => {
    try {
      return c.json(await hosts.tree(c.req.param('id')))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  return app
}
