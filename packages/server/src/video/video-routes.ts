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
import { ko } from 'zod/locales'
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

/** 화면과 명령이 같은 동작을 쓴다. prefix만 다르다. */
function mount(app: Hono, prefix: string, video: VideoService): void {
  const error = ko().localeError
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

/** 화면 API. 작업 목록이 바뀌면 WebSocket의 `video.changed`로도 간다. */
export function mountVideoRoutes(app: Hono, video: VideoService): void {
  mount(app, '/api/v1/video', video)
}

/** `pitter video`가 부르는 경로. 명령 토큰을 확인하는 앱에 붙인다. */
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
 * 산출물 내려받기. `<video>`가 인증 헤더를 붙이지 못하므로 주소의 토큰으로만 확인한다(인증 미들웨어 밖).
 * 토큰은 `link`가 만든 것만 받고, 탐색(seek)을 위해 Range를 지원한다.
 */
export function mountVideoFileRoute(app: Hono, video: VideoService): void {
  app.get('/video-file/:token', (c) => {
    const path = video.linked(c.req.param('token'))
    let size: number
    try {
      if (!path) throw new Error('gone')
      size = statSync(path).size
    } catch {
      return c.json({ code: 'not_found', message: '주소가 만료됐거나 파일이 없다.' } satisfies ApiError, 404)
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
    // `bytes=-N`은 끝의 N바이트다.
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
