import {
  ConnectionAnswer,
  ConnectionCreate,
  ConnectionOpen,
  ConnectionUpdate,
  HostKeyAnswer,
  type ApiError,
  type ConnectionResult,
  type ConnectionsSnapshot,
} from '@pitter/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import type * as z from 'zod'
import { ko } from 'zod/locales'
import { ConnectionRefused, type ConnectionsStore } from './connections-store.js'
import type { SshTerminals } from './ssh-terminals.js'

const AT = '/api/v1/connections'
const ONE = `${AT}/:id` as const

/** 등록한 기기에서 온 요청. 맥 창에서는 없고 막지 않는다. */
export type ConnectionPhone = { unlocked(c: Context): boolean; deviceOf(c: Context): string }

class Locked extends Error {}

/**
 * 연결 목록과 SSH 터미널 열기. 폰에서 만들기·고치기·지우기, 운영 연결 열기, 바뀐 호스트 키 받기는
 * 관리 잠금을 푼 뒤에 한다. 비밀값은 받기만 하고 돌려주지 않는다.
 */
export function mountConnectionRoutes(
  app: Hono,
  store: ConnectionsStore,
  terminals: SshTerminals,
  phone?: ConnectionPhone,
): void {
  const error = ko().localeError
  const { opener } = terminals
  const open = (c: Context) => !phone || phone.unlocked(c)
  const locked = (c: Context) =>
    c.json({ code: 'locked', message: '원격 관리 잠금을 풀어야 한다.' } satisfies ApiError, 403)
  const reply = async (c: Context, fn: () => object | Promise<object>) => {
    try {
      return c.json(await fn())
    } catch (e) {
      if (e instanceof Locked) return locked(c)
      if (!(e instanceof ConnectionRefused)) throw e
      return e.code === 'not_found'
        ? c.json({ code: 'not_found', message: e.message } satisfies ApiError, 404)
        : c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
    }
  }
  const body = async <T>(c: Context, schema: z.ZodType<T>, fn: (q: T) => object | Promise<object>) => {
    const q = schema.safeParse(await c.req.json().catch(() => null), { error })
    if (q.success) return reply(c, () => fn(q.data))
    // 틀린 칸의 이름만 알린다. 받은 값에는 비밀값이 있을 수 있다.
    const message = q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
    return c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  }
  const admin: MiddlewareHandler = async (c, next) => (open(c) ? next() : locked(c))
  /** 잠금을 푼 폰이 연 운영 터미널에는 그 폰만 붙는다. */
  const opened = (c: Context, result: ConnectionResult) => {
    if (phone && open(c) && result.state === 'opened') terminals.grant(result.terminal.terminalId, phone.deviceOf(c))
    return result
  }

  app.get(AT, (c) =>
    reply(c, () => {
      const list = terminals.list().filter((t) => open(c) || !opener.production(t.connectionId))
      if (phone && open(c)) for (const t of list) terminals.grant(t.terminalId, phone.deviceOf(c))
      return { connections: store.list(), terminals: list } satisfies ConnectionsSnapshot
    }),
  )
  app.post(AT, admin, (c) => body(c, ConnectionCreate, (q) => store.create(q)))
  // `/connections/answer`가 `/connections/:id`보다 먼저 걸리게 둔다.
  app.post(`${AT}/answer`, (c) =>
    body(c, ConnectionAnswer, async (q) => opened(c, await opener.answer(q.attempt, q.answers))),
  )
  app.patch(ONE, admin, (c) =>
    body(c, ConnectionUpdate, async (q) => {
      const next = await store.update(c.req.param('id'), q)
      opener.drop(next.id)
      return next
    }),
  )
  app.delete(ONE, admin, (c) =>
    reply(c, () => {
      const id = c.req.param('id')
      store.remove(id)
      opener.drop(id)
      terminals.removed(id)
      return { ok: true }
    }),
  )
  app.post(`${ONE}/open`, (c) =>
    body(c, ConnectionOpen, async (q) => {
      const id = c.req.param('id')
      if (!open(c) && opener.production(id)) throw new Locked()
      return opened(c, await terminals.open(id, q))
    }),
  )
  app.post(`${ONE}/host-key`, (c) =>
    body(c, HostKeyAnswer, (q) => {
      const id = c.req.param('id')
      if (!q.accept) return { ok: true }
      if (!open(c) && opener.replacesKey(id)) throw new Locked()
      opener.trust(id, q.seen)
      return { ok: true }
    }),
  )
}
