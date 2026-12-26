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
import { byteRange, mediaType } from '../shared/media.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

type Host = ReturnType<HostsService['gitFor']>
const BASE = '/api/v1/hosts/:id/files'

/** REST for worktree files. Requests that change something accept only relative paths (FilePath). */
export function mountWorktreeFileRoutes(app: Hono, hosts: HostsService): void {
  const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  const missing = (c: Context) =>
    c.json({ code: 'not_found', message: 'That file does not exist.' } satisfies ApiError, 404)
  const answer = async (c: Context, run: () => Promise<object>) => {
    try {
      return c.json(await run())
    } catch (e) {
      if (e instanceof FileMissing) return missing(c)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  /** Requests that change something. If it is unknown whether it was processed, answers outcome_unknown and does not resend. */
  const change = <T>(name: string, method: string, schema: z.ZodType<T>, run: (h: Host, a: T) => Promise<object>) =>
    app.post(`${BASE}/${name}`, async (c) => {
      const body = schema.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return bad(c, body.error.issues[0]?.message ?? 'The file request is not in the right format.')
      return answer(c, () =>
        run(hosts.gitFor(c.req.param('id')!), body.data).catch((e: unknown) => {
          throw settled(method, e)
        }),
      )
    })

  app.get(`${BASE}/list`, (c) => {
    const worktree = c.req.query('worktree')
    if (!worktree) return bad(c, 'worktree is required.')
    return answer(c, () => {
      const h = hosts.gitFor(c.req.param('id'))
      return h.files.list(h.conn, worktree, c.req.query('path') ?? '')
    })
  })
  app.get(`${BASE}/read`, (c) => {
    const [worktree, path, id] = [c.req.query('worktree'), c.req.query('path'), c.req.param('id')]
    if (!worktree || !path) return bad(c, 'worktree and path are required.')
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
  // Give it in pages so that even long text can be read to the end.
  app.get(`${BASE}/text`, (c) => {
    const [worktree, path, offset] = [
      c.req.query('worktree'),
      FilePath.safeParse(c.req.query('path')),
      Number(c.req.query('offset') ?? 0),
    ]
    if (!worktree || !path.success || !Number.isSafeInteger(offset) || offset < 0)
      return bad(c, 'worktree, a path inside the worktree, and an offset of 0 or more are required.')
    return answer(c, async (): Promise<TextPage> => {
      const h = hosts.gitFor(c.req.param('id'))
      const a = { path: path.data, offset, length: TEXT_PAGE_BYTES }
      const got = await h.files.chunk(h.conn, worktree, a, c.req.raw.signal)
      if (!got) throw new FileMissing()
      return textPage(got.bytes, offset, got.size)
    })
  })
  // Gives the file's bytes as they are. Used to show images, PDFs and videos and to read the rest of long text.
  app.get(`${BASE}/raw`, async (c) => {
    const [worktree, path] = [c.req.query('worktree'), FilePath.safeParse(c.req.query('path'))]
    if (!worktree || !path.success) return bad(c, 'worktree and a path inside the worktree are required.')
    const want = byteRange(c.req.header('range'))
    if (want === 'bad') return bad(c, 'Range accepts only a single bytes range.')
    const { signal } = c.req.raw
    try {
      const h = hosts.gitFor(c.req.param('id'))
      const read = (offset: number, length: number) =>
        h.files.chunk(h.conn, worktree, { path: path.data, offset, length: Math.min(length, FILE_CHUNK_BYTES) }, signal)
      // A range counted from the end needs the size to decide where it starts.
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
        // Keeps an SVG or HTML from running scripts as if it were a screen of this server.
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
            // The file shrank while being read. The promised length cannot be met, so disconnect.
            if (!got?.length) return out.error(new Error('The file changed while being read.'))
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

  // If the screen aborts the request because of new typing, orca's search stops too.
  app.get(`${BASE}/find`, (c) => {
    const [worktree, query] = [c.req.query('worktree'), c.req.query('query') ?? '']
    if (!worktree || query.length > 256)
      return bad(c, 'worktree is required, and the name to find can be up to 256 characters.')
    return answer(c, () => {
      const h = hosts.gitFor(c.req.param('id'))
      return h.files.find(h.conn, worktree, query, c.req.raw.signal)
    })
  })
  app.post(`${BASE}/search`, async (c) => {
    const body = SearchTextRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return bad(c, 'The search request is not in the right format.')
    const { worktree, ...a } = body.data
    return answer(c, () => {
      const h = hosts.gitFor(c.req.param('id'))
      return h.files.search(h.conn, worktree, a, c.req.raw.signal)
    })
  })
}

class FileMissing extends Error {}

/** Bytes in one page of text. Less than what orca gives at a time. */
const TEXT_PAGE_BYTES = 256 * 1024

/** Makes one page of text from the bytes read. If more follows, cuts at a line end, or between characters if there is no line. */
export function textPage(bytes: Uint8Array, offset: number, size: number): TextPage {
  // With a NUL, it is not text.
  if (bytes.includes(0)) return { content: '', size, binary: true }
  let end = bytes.length
  if (offset + end < size) {
    const line = bytes.lastIndexOf(10)
    if (line >= 0) end = line + 1
    else {
      // If the last character has not fully arrived, cut before it.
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
