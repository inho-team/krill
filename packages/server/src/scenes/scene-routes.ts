import { CliSceneSave, CliSceneShot, type ApiError } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { en } from 'zod/locales'
import { BrowserError } from '../browser/browser-url.js'
import type { SceneShots } from './scene-shot.js'
import { SceneError, type SceneService } from './scenes.js'
import { toApiError } from '../shared/http.js'

const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies ApiError, 400)

const reply = async (c: Context, fn: () => object | Promise<object>) => {
  try {
    return c.json(await fn())
  } catch (e) {
    if (e instanceof SceneError) return c.json({ code: e.code, message: e.message } satisfies ApiError, e.status)
    if (e instanceof BrowserError) return c.json({ code: e.code, message: e.message } satisfies ApiError, 400)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
}

/** Version number. undefined if missing, null if it is not a number. */
const numberOf = (s: string | undefined) => (s === undefined ? undefined : /^[1-9]\d{0,8}$/.test(s) ? Number(s) : null)

/** Screen API. Only the command uploads; only the screen deletes. */
export function mountSceneRoutes(app: Hono, scenes: SceneService): void {
  const at = '/api/v1/scenes'
  app.get(at, (c) => reply(c, () => scenes.snapshot()))
  app.get(`${at}/kit`, (c) => reply(c, () => ({ kit: scenes.kit() })))
  app.get(`${at}/:name/source`, (c) => {
    const n = numberOf(c.req.query('n'))
    return n === null ? bad(c, 'That is not a version number.') : reply(c, () => scenes.load(c.req.param('name'), n))
  })
  app.delete(`${at}/:name`, (c) =>
    reply(c, () => {
      scenes.delete(c.req.param('name'))
      return scenes.snapshot()
    }),
  )
}

export type SceneCli = { service: SceneService; shots: SceneShots }

/** Routes that `pitter scene` calls. */
export function mountSceneCliRoutes(cli: Hono, scenes: SceneCli): void {
  const error = en().localeError
  const post = <T>(path: string, schema: z.ZodType<T>, fn: (q: T, c: Context) => object | Promise<object>) =>
    cli.post(path, async (c) => {
      const q = schema.safeParse(await c.req.json().catch(() => null), { error })
      if (q.success) return reply(c, () => fn(q.data, c))
      return bad(c, q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; '))
    })
  cli.get('/scenes', (c) => reply(c, () => ({ scenes: scenes.service.list() })))
  post('/scenes', CliSceneSave, (q) => scenes.service.save(q.files))
  cli.get('/scenes/:name/files', (c) => {
    const n = numberOf(c.req.query('n'))
    return n === null
      ? bad(c, 'That is not a version number.')
      : reply(c, () => scenes.service.source(c.req.param('name'), n))
  })
  post('/scenes/:name/shot', CliSceneShot, (q, c) => scenes.shots.take(c.req.param('name')!, q))
}
