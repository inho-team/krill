import { Readable } from 'node:stream'
import { MailAccountCreate, MailAccountUpdate, type MailApiError } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { failureOf, MailRefused } from './errors.js'
import { parsePosition, type MailService } from './mail.js'

const AT = '/api/v1/mail'
const ACCOUNT = `${AT}/accounts/:id` as const
const MESSAGE = `${AT}/messages/:id` as const

/** Turns the name a sender chose into one that is safe to save. */
function fileName(name: string, type: string): string {
  const clean = (name.split(/[\\/]/).at(-1) ?? '')
    // Control characters, and marks that reverse the text to disguise the extension.
    .replace(/[\p{Cc}\p{Cf}"]/gu, '')
    .trim()
    .replace(/^\.+/, '')
  const short = [...clean].slice(0, 150).join('')
  return short || `attachment${type === 'message/rfc822' ? '.eml' : ''}`
}

/** encodeURIComponent keeps characters that the header reserves, and refuses lone surrogates. */
const headerName = (name: string) =>
  encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** Mail for the desktop window. Phones are not served yet, so this is not mounted for them. */
export function mountMailRoutes(app: Hono, mail: MailService): void {
  const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies MailApiError, 400)
  const reply = async (c: Context, fn: () => Promise<object> | object) => {
    try {
      const result = await fn()
      return result instanceof Response ? result : c.json(result)
    } catch (e) {
      if (e instanceof MailRefused)
        return c.json({ code: e.code, message: e.message } satisfies MailApiError, e.code === 'conflict' ? 409 : 404)
      const failure = failureOf(e)
      if (!failure) throw e
      return c.json({ code: 'mail_failed', message: `Mail failed: ${failure}`, failure } satisfies MailApiError, 502)
    }
  }
  const body = async <T>(c: Context, schema: z.ZodType<T>, fn: (q: T) => Promise<object>) => {
    const q = schema.safeParse(await c.req.json().catch(() => null))
    if (q.success) return reply(c, () => fn(q.data))
    // Names of the wrong fields only. The values may hold the password.
    const fields = [...new Set(q.error.issues.map((i) => i.path.join('.') || 'body'))]
    return bad(c, `Invalid: ${fields.join(', ')}`)
  }

  app.use(`${AT}/*`, async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })
  app.get(`${AT}/accounts`, (c) => reply(c, () => ({ accounts: mail.list() })))
  app.post(`${AT}/accounts`, (c) => body(c, MailAccountCreate, (q) => mail.create(q)))
  app.patch(ACCOUNT, (c) => body(c, MailAccountUpdate, (q) => mail.update(c.req.param('id'), q)))
  app.delete(ACCOUNT, (c) =>
    reply(c, () => {
      mail.remove(c.req.param('id'))
      return { ok: true }
    }),
  )
  app.get(`${AT}/messages`, (c) => {
    const { account, before } = c.req.query()
    const position = before === undefined ? undefined : parsePosition(before)
    if (before !== undefined && !position) return bad(c, 'Invalid: before')
    return reply(c, () => mail.page(account, position))
  })
  app.get(MESSAGE, (c) => reply(c, () => mail.open(c.req.param('id'), c.req.query('images') === '1')))
  app.get(`${MESSAGE}/attachments/:part`, (c) => {
    const part = c.req.param('part')
    if (!/^\d+(\.\d+)*$/.test(part)) return bad(c, 'Invalid: part')
    return reply(c, async () => {
      const { file, content } = await mail.attachment(c.req.param('id'), part)
      return new Response(Readable.toWeb(content) as ReadableStream, {
        headers: {
          // Never the type the sender chose, so nothing is shown in place.
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename*=UTF-8''${headerName(fileName(file.name, file.type))}`,
          'x-content-type-options': 'nosniff',
          'content-security-policy': "sandbox; default-src 'none'",
        },
      })
    })
  })
  app.get(`${AT}/search`, (c) => {
    const { q = '', account } = c.req.query()
    const text = q.trim()
    if (!text || text.length > 200) return bad(c, 'Invalid: q')
    return reply(c, () => mail.search(text, account))
  })
}
