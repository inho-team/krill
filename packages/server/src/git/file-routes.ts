import { FILE_CHUNK_BYTES, SAFE_WRITE_CAPABILITY } from '@pitter/orca-client'
import {
  CreateFileRequest,
  DeleteFileRequest,
  FilePath,
  RenameFileRequest,
  SearchTextRequest,
  WriteFileRequest,
  FormatFileRequest,
  type ApiError,
  type FileContent,
  type TextPage,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { settled } from '../shared/errors.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

type Host = ReturnType<HostsService['gitFor']>
const BASE = '/api/v1/hosts/:id/files'

/** 워크트리 파일 REST. 바꾸는 요청의 경로는 상대 경로만 받는다(FilePath). */
export function mountWorktreeFileRoutes(app: Hono, hosts: HostsService): void {
  const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  const missing = (c: Context) => c.json({ code: 'not_found', message: '그 파일이 없다.' } satisfies ApiError, 404)
  const answer = async (c: Context, run: () => Promise<object>) => {
    try {
      return c.json(await run())
    } catch (e) {
      if (e instanceof FileMissing) return missing(c)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  /** 바꾸는 요청. 처리됐는지 모르면 outcome_unknown으로 답하고 다시 보내지 않는다. */
  const change = <T>(name: string, method: string, schema: z.ZodType<T>, run: (h: Host, a: T) => Promise<object>) =>
    app.post(`${BASE}/${name}`, async (c) => {
      const body = schema.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return bad(c, body.error.issues[0]?.message ?? '파일 요청 형식이 맞지 않다.')
      return answer(c, () =>
        run(hosts.gitFor(c.req.param('id')!), body.data).catch((e: unknown) => {
          throw settled(method, e)
        }),
      )
    })

  app.get(`${BASE}/list`, (c) => {
    const worktree = c.req.query('worktree')
    if (!worktree) return bad(c, 'worktree가 필요하다.')
    return answer(c, () => {
      const h = hosts.gitFor(c.req.param('id'))
      return h.files.list(h.conn, worktree, c.req.query('path') ?? '')
    })
  })
  app.get(`${BASE}/read`, (c) => {
    const [worktree, path, id] = [c.req.query('worktree'), c.req.query('path'), c.req.param('id')]
    if (!worktree || !path) return bad(c, 'worktree와 path가 필요하다.')
    return answer(c, async (): Promise<FileContent> => {
      const h = hosts.gitFor(id)
      const { version, ...file } = await h.files.read(h.conn, worktree, path)
      if (version === undefined) return file
      return hosts.capabilities(id).includes(SAFE_WRITE_CAPABILITY)
        ? { ...file, version }
        : { ...file, locked: 'update' }
    })
  })
  change('format', 'files.formatText', FormatFileRequest, (h, { worktree, ...a }) =>
    h.files.format(h.conn, worktree, a),
  )
  // 큰 글도 끝까지 읽도록 쪽으로 나눠 준다.
  app.get(`${BASE}/text`, (c) => {
    const [worktree, path, offset] = [
      c.req.query('worktree'),
      FilePath.safeParse(c.req.query('path')),
      Number(c.req.query('offset') ?? 0),
    ]
    if (!worktree || !path.success || !Number.isSafeInteger(offset) || offset < 0)
      return bad(c, 'worktree, 워크트리 안의 path, 0 이상의 offset이 필요하다.')
    return answer(c, async (): Promise<TextPage> => {
      const h = hosts.gitFor(c.req.param('id'))
      const a = { path: path.data, offset, length: TEXT_PAGE_BYTES }
      const got = await h.files.chunk(h.conn, worktree, a, c.req.raw.signal)
      if (!got) throw new FileMissing()
      return textPage(got.bytes, offset, got.size)
    })
  })
  // 파일의 바이트를 그대로 준다. 이미지·PDF·영상을 보이고 큰 글의 뒷부분을 읽는 데 쓴다.
  app.get(`${BASE}/raw`, async (c) => {
    const [worktree, path] = [c.req.query('worktree'), FilePath.safeParse(c.req.query('path'))]
    if (!worktree || !path.success) return bad(c, 'worktree와 워크트리 안의 path가 필요하다.')
    const want = byteRange(c.req.header('range'))
    if (want === 'bad') return bad(c, 'Range는 bytes 구간 하나만 받는다.')
    const { signal } = c.req.raw
    try {
      const h = hosts.gitFor(c.req.param('id'))
      const read = (offset: number, length: number) =>
        h.files.chunk(h.conn, worktree, { path: path.data, offset, length: Math.min(length, FILE_CHUNK_BYTES) }, signal)
      // 끝에서 센 구간은 크기를 알아야 시작을 정한다.
      let first = await read(
        want?.start ?? 0,
        want?.last !== undefined ? 1 : want?.end === undefined ? FILE_CHUNK_BYTES : want.end - want.start! + 1,
      )
      if (!first) throw new FileMissing()
      const { size } = first
      const start = want?.last === undefined ? (want?.start ?? 0) : Math.max(0, size - want.last)
      if (want?.last !== undefined) first = (await read(start, size - start)) ?? first
      const end = Math.min(want?.end ?? size - 1, size - 1)
      const headers = {
        'content-type': mediaType(path.data),
        'accept-ranges': 'bytes',
        'cache-control': 'private, no-store',
        // SVG나 HTML이 이 서버의 화면처럼 스크립트를 돌리지 못한다.
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        'x-content-type-options': 'nosniff',
      }
      if (want && (start >= size || end < start))
        return c.body(null, 416, { ...headers, 'content-range': `bytes */${size}` })
      let at = start
      let next: Uint8Array | undefined = first.bytes
      const body = new ReadableStream<Uint8Array>({
        async pull(out) {
          try {
            const got = next ?? (await read(at, end - at + 1))?.bytes
            next = undefined
            // 읽는 사이 파일이 줄었다. 약속한 길이를 채울 수 없으므로 끊는다.
            if (!got?.length) return out.error(new Error('읽는 사이 파일이 바뀌었다.'))
            const part = got.subarray(0, end - at + 1)
            out.enqueue(part)
            at += part.length
            if (at > end) out.close()
          } catch (e) {
            out.error(e)
          }
        },
      })
      return new Response(size === 0 ? null : body, {
        status: want ? 206 : 200,
        headers: {
          ...headers,
          'content-length': String(size === 0 ? 0 : end - start + 1),
          ...(want ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
        },
      })
    } catch (e) {
      if (e instanceof FileMissing) return missing(c)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  change('write', 'files.writeIfUnchanged', WriteFileRequest, (h, { worktree, ...a }) =>
    h.files.write(h.conn, worktree, a),
  )
  change('create', 'files.createFile', CreateFileRequest, (h, a) => h.files.create(h.conn, a.worktree, a.path))
  change('rename', 'files.rename', RenameFileRequest, (h, { worktree, ...a }) => h.files.rename(h.conn, worktree, a))
  change('delete', 'files.delete', DeleteFileRequest, async (h, { worktree, ...a }) => {
    await h.files.remove(h.conn, worktree, a)
    return { state: 'done' }
  })

  // 화면이 새로 입력해 요청을 끊으면 orca의 찾기도 멈춘다.
  app.get(`${BASE}/find`, (c) => {
    const [worktree, query] = [c.req.query('worktree'), c.req.query('query') ?? '']
    if (!worktree || query.length > 256) return bad(c, 'worktree가 필요하고 찾을 이름은 256자까지다.')
    return answer(c, () => {
      const h = hosts.gitFor(c.req.param('id'))
      return h.files.find(h.conn, worktree, query, c.req.raw.signal)
    })
  })
  app.post(`${BASE}/search`, async (c) => {
    const body = SearchTextRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return bad(c, '찾기 요청 형식이 맞지 않다.')
    const { worktree, ...a } = body.data
    return answer(c, () => {
      const h = hosts.gitFor(c.req.param('id'))
      return h.files.search(h.conn, worktree, a, c.req.raw.signal)
    })
  })
}

class FileMissing extends Error {}

/** 글 한 쪽의 바이트. orca가 한 번에 주는 양보다 작다. */
const TEXT_PAGE_BYTES = 256 * 1024

/** 읽은 바이트를 글 한 쪽으로 만든다. 뒤가 더 있으면 줄 끝에서, 줄이 없으면 글자 사이에서 자른다. */
export function textPage(bytes: Uint8Array, offset: number, size: number): TextPage {
  // NUL이 있으면 글이 아니다.
  if (bytes.includes(0)) return { content: '', size, binary: true }
  let end = bytes.length
  if (offset + end < size) {
    const line = bytes.lastIndexOf(10)
    if (line >= 0) end = line + 1
    else {
      // 마지막 글자가 다 오지 않았으면 그 글자 앞에서 끊는다.
      let lead = end - 1
      while (lead > 0 && (bytes[lead]! & 0xc0) === 0x80) lead--
      const b = bytes[lead]!
      const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1
      if (lead > 0 && lead + need > end) end = lead
    }
  }
  const content = new TextDecoder().decode(bytes.subarray(0, end))
  return { content, size, ...(offset + end < size ? { next: offset + end } : {}) }
}

/** Range 머리말의 구간 하나. last는 끝에서 센 바이트 수다. 없으면 파일 전체다. */
export function byteRange(
  header: string | undefined,
): { start?: number; end?: number; last?: number } | 'bad' | undefined {
  if (header === undefined) return undefined
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'bad'
  const [a, b] = [Number(m[1]), Number(m[2])]
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return 'bad'
  if (m[1] === '') return b > 0 ? { last: b } : 'bad'
  if (m[2] === '') return { start: a }
  return b >= a ? { start: a, end: b } : 'bad'
}

const MEDIA: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
}
/** 화면이 그대로 보일 수 있는 형식만 이름을 준다. 나머지는 내려받는 바이트다. */
export const mediaType = (path: string): string =>
  MEDIA[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'
