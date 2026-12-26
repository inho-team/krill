import { createReadStream, statSync } from 'node:fs'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import {
  VideoCheckRequest,
  VideoDraftRequest,
  VideoFrameRequest,
  VideoJobCreate,
  VideoLinkRequest,
  VideoModelRequest,
  VideoWaitRequest,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { en } from 'zod/locales'
import { toApiError } from '../shared/http.js'
import { VideoError, type VideoService } from './video.js'

const reply = async (c: Context, fn: () => object | Promise<object>) => {
  try {
    return c.json(await fn())
  } catch (e) {
    if (e instanceof VideoError) return c.json({ code: e.code, message: e.message } satisfies ApiError, e.status)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
}

/** The screen and the command use the same actions. Only the prefix differs. */
function mount(app: Hono, prefix: string, video: VideoService): void {
  const error = en().localeError
  const post = <T>(path: string, schema: z.ZodType<T>, fn: (q: T, c: Context) => object | Promise<object>) =>
    app.post(`${prefix}${path}`, async (c) => {
      const q = schema.safeParse(await c.req.json().catch(() => null), { error })
      if (!q.success) {
        const message = q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
        return c.json({ code: 'bad_request', message } satisfies ApiError, 400)
      }
      return reply(c, () => fn(q.data, c))
    })
  app.get(`${prefix}/status`, (c) => reply(c, () => video.status()))
  app.get(`${prefix}/schema`, (c) => reply(c, async () => ({ schema: await video.schema(c.req.query('kind')) })))
  post('/check', VideoCheckRequest, (q) => video.check(q))
  post('/frame', VideoFrameRequest, (q) => video.frame(q))
  post('/draft', VideoDraftRequest, (q) => video.draft(q.episode))
  post('/model', VideoModelRequest, (q) => video.model(q))
  app.get(`${prefix}/jobs`, (c) => reply(c, () => ({ jobs: video.list() })))
  post('/jobs', VideoJobCreate, (q) => ({ job: video.create(q) }))
  app.get(`${prefix}/jobs/:id`, (c) => reply(c, () => ({ job: video.get(c.req.param('id')) })))
  app.post(`${prefix}/jobs/:id/cancel`, (c) => reply(c, () => ({ job: video.cancel(c.req.param('id')) })))
  post('/jobs/:id/wait', VideoWaitRequest, async (q, c) => ({
    job: await video.wait(c.req.param('id')!, q.seconds, c.req.raw.signal),
  }))
  post('/jobs/:id/link', VideoLinkRequest, (q, c) => video.link(c.req.param('id')!, q.name))
}

/** Screen API. When the job list changes, it also goes out as `video.changed` over WebSocket. */
export function mountVideoRoutes(app: Hono, video: VideoService): void {
  mount(app, '/api/v1/video', video)
}

/** Routes that `pitter video` calls. Attached to the app that checks the command token. */
export function mountVideoCliRoutes(cli: Hono, video: VideoService): void {
  mount(cli, '/video', video)
}

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.srt': 'application/x-subrip; charset=utf-8',
  '.wav': 'audio/wav',
  '.json': 'application/json; charset=utf-8',
}

/**
 * Downloads outputs. `<video>` cannot attach an auth header, so only the token in the address is checked (outside the auth middleware).
 * Accepts only tokens made by `link`, and supports Range for seeking.
 */
export function mountVideoFileRoute(app: Hono, video: VideoService): void {
  app.get('/video-file/:token', (c) => {
    const path = video.linked(c.req.param('token'))
    let size: number
    try {
      if (!path) throw new Error('gone')
      size = statSync(path).size
    } catch {
      return c.json(
        { code: 'not_found', message: 'The address expired or the file does not exist.' } satisfies ApiError,
        404,
      )
    }
    const headers: Record<string, string> = {
      'content-type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'private, no-store',
    }
    const range = c.req.header('range')?.match(/^bytes=(\d*)-(\d*)$/)
    if (!range || (range[1] === '' && range[2] === '')) {
      headers['content-length'] = String(size)
      return new Response(size ? (Readable.toWeb(createReadStream(path)) as ReadableStream) : null, { headers })
    }
    // `bytes=-N` means the last N bytes.
    const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1])
    const end = range[1] === '' || range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1)
    if (start > end || start >= size)
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    headers['content-range'] = `bytes ${start}-${end}/${size}`
    headers['content-length'] = String(end - start + 1)
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
      status: 206,
      headers,
    })
  })
}
