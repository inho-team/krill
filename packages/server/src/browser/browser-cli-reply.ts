import { ActionError } from '@pitter/browser'
import type { ApiError } from '@pitter/protocol'
import type { Context } from 'hono'
import type * as z from 'zod'
import { en } from 'zod/locales'
import { BROWSER_STATUS } from './browser-status.js'
import { BrowserError } from './browser-url.js'
import { toApiError } from '../shared/http.js'

const STATUS: Partial<Record<ActionError['code'], 400 | 404 | 409>> = {
  bad_request: 400,
  not_found: 404,
  page_closed: 404,
}

/** Answers for commands that use the browser. Turns errors into codes the command understands. */
export async function reply(c: Context, fn: () => object | Promise<object>): Promise<Response> {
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

export async function read<T>(
  c: Context,
  schema: z.ZodType<T>,
  fn: (v: T) => object | Promise<object>,
): Promise<Response> {
  const body = schema.safeParse(await c.req.json().catch(() => null), { error: en().localeError })
  if (body.success) return reply(c, () => fn(body.data))
  const message = body.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
  return c.json({ code: 'bad_request', message } satisfies ApiError, 400)
}
