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
import { en } from 'zod/locales'
import { ConnectionRefused, type ConnectionsStore } from './connections-store.js'
import type { SshTerminals } from './ssh-terminals.js'

const AT = '/api/v1/connections'
const ONE = `${AT}/:id` as const

/** Requests from a registered device. Absent on the Mac window, which is not blocked. */
export type ConnectionPhone = { unlocked(c: Context): boolean; deviceOf(c: Context): string }

class Locked extends Error {}

/**
 * Connection list and opening SSH terminals. On phones, creating, editing, deleting, opening production connections and accepting a changed host key
 * require the admin lock to be opened first. Secrets are only received, never returned.
 */
export function mountConnectionRoutes(
  app: Hono,
  store: ConnectionsStore,
  terminals: SshTerminals,
  phone?: ConnectionPhone,
): void {
  const error = en().localeError
  const { opener } = terminals
  const open = (c: Context) => !phone || phone.unlocked(c)
  const locked = (c: Context) =>
    c.json({ code: 'locked', message: 'The remote admin lock must be opened.' } satisfies ApiError, 403)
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
    // Report only the names of the wrong fields. The received values may contain secrets.
    const message = q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
    return c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  }
  const admin: MiddlewareHandler = async (c, next) => (open(c) ? next() : locked(c))
  /** Only the phone that opened the lock can attach to a production terminal it opened. */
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
  // Keep `/connections/answer` matching before `/connections/:id`.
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
