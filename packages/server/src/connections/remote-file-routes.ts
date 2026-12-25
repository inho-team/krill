import {
  RemoteChmod,
  RemoteFolderCreate,
  RemotePath,
  RemoteRemove,
  RemoteRemoveCheck,
  RemoteRename,
  RemoteTextSave,
  TransferAction,
  TransferCheck,
  TransferCreate,
  type ApiError,
  type FileError,
  type FileFailure,
  type FolderListing,
  type RemoteEntry,
} from '@pitter/protocol'
import { joinPath, parentOf, type RemoteFiles } from '@pitter/connections/files'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import type * as z from 'zod'
import { ko } from 'zod/locales'
import type { ConnectionPhone } from './connection-routes.js'
import { ConnectionRefused } from './connections-store.js'
import { fileError, refuse } from './file-errors.js'
import { listLocal } from './local-files.js'
import { countRemoval, removeAll } from './remote-remove.js'
import type { RemoteSessions } from './remote-sessions.js'
import { receive, sendFile } from './remote-stream.js'
import { readText, saveText } from './remote-text.js'
import type { SshOpener } from './ssh-opener.js'
import type { Transfers } from './transfers.js'

const AT = '/api/v1/connections/:id/files'
const TRANSFERS = '/api/v1/transfers'

export type FileServices = { opener: SshOpener; sessions: RemoteSessions; transfers: Transfers }

const STATUS: Partial<Record<FileFailure, 403 | 404 | 409 | 502 | 500>> = {
  closed: 409,
  exists: 409,
  source_changed: 409,
  not_found: 404,
  denied: 403,
  lost: 502,
  failed: 500,
}

/**
 * 저장한 서버의 파일과 전송. 폰에서 운영 연결은 관리 잠금을 푼 뒤에만 연다.
 * 전송과 이 컴퓨터의 폴더는 컴퓨터의 파일 전부를 보이므로 폰에서는 늘 잠금을 푼 뒤에 쓴다.
 */
export function mountRemoteFileRoutes(app: Hono, s: FileServices, phone?: ConnectionPhone): void {
  const error = ko().localeError
  const open = (c: Context) => !phone || phone.unlocked(c)
  const locked = (c: Context) =>
    c.json({ code: 'locked', message: '원격 관리 잠금을 풀어야 한다.' } satisfies ApiError, 403)
  const admin: MiddlewareHandler = async (c, next) => (open(c) ? next() : locked(c))
  const reply = async (c: Context, fn: () => object | Promise<object>) => {
    try {
      const r = await fn()
      return r instanceof Response ? r : c.json(r)
    } catch (e) {
      if (e instanceof ConnectionRefused)
        return c.json(
          { code: e.code === 'not_found' ? 'not_found' : 'bad_request', message: e.message } satisfies ApiError,
          e.code === 'not_found' ? 404 : 400,
        )
      const f = fileError(e)
      return c.json(
        { code: 'file_failed', failure: f.code, message: f.message } satisfies FileError,
        STATUS[f.code] ?? 400,
      )
    }
  }
  const body = async <T>(c: Context, schema: z.ZodType<T>, fn: (q: T) => object | Promise<object>) => {
    const q = schema.safeParse(await c.req.json().catch(() => null), { error })
    if (q.success) return reply(c, () => fn(q.data))
    const message = q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
    return c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  }
  /** 폰에서 잠금을 풀지 않고 운영 연결의 파일에 닿지 못하게 한다. */
  const guard: MiddlewareHandler = async (c, next) => {
    if (open(c)) return next()
    try {
      return s.opener.production(c.req.param('id')!) ? locked(c) : next()
    } catch {
      return c.json({ code: 'not_found', message: '연결을 찾을 수 없다.' } satisfies ApiError, 404)
    }
  }
  const session = (c: Context) => {
    const found = s.sessions.find(c.req.param('id')!)
    if (!found) throw refuse('closed', '파일용 연결이 열려 있지 않다')
    return found
  }
  const pathOf = (c: Context) => {
    const path = RemotePath.safeParse(c.req.query('path'))
    if (!path.success) throw refuse('name', '서버의 절대 경로가 필요하다')
    return path.data
  }

  app.use(AT, guard)
  app.use(`${AT}/*`, guard)
  app.post(`${AT}/open`, (c) => reply(c, () => s.sessions.open(c.req.param('id'))))
  app.get(AT, (c) => reply(c, () => listRemote(session(c).files, pathOf(c))))
  app.get(`${AT}/text`, (c) => reply(c, () => readText(session(c).files, pathOf(c))))
  app.put(`${AT}/text`, (c) => body(c, RemoteTextSave, (q) => saveText(session(c).files, q)))
  app.post(`${AT}/folder`, (c) => body(c, RemoteFolderCreate, (q) => ok(session(c).files.mkdir(q.path))))
  app.post(`${AT}/rename`, (c) => body(c, RemoteRename, (q) => ok(session(c).files.rename(q.from, q.to))))
  app.post(`${AT}/mode`, (c) => body(c, RemoteChmod, (q) => ok(session(c).files.chmod(q.path, q.mode))))
  app.post(`${AT}/remove/check`, (c) =>
    body(c, RemoteRemoveCheck, async (q) => {
      const { files, home } = session(c)
      const { confirm, ...count } = await countRemoval(files, q.paths, home)
      return { ...count, ...(confirm !== undefined && s.opener.production(c.req.param('id')) ? { confirm } : {}) }
    }),
  )
  app.post(`${AT}/remove`, (c) =>
    body(c, RemoteRemove, async (q) => {
      const { files, home } = session(c)
      if (s.opener.production(c.req.param('id'))) await confirmed(files, q)
      return ok(removeAll(files, q.paths, home))
    }),
  )
  app.get(`${AT}/content`, (c) =>
    reply(c, async () => {
      const { size, body: stream } = await sendFile(session(c).files, pathOf(c))
      return new Response(stream, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(size),
          'cache-control': 'no-store',
        },
      })
    }),
  )
  app.put(`${AT}/content`, (c) =>
    reply(c, async () => {
      const { files } = session(c)
      const length = c.req.header('content-length')
      const q = {
        path: pathOf(c),
        overwrite: c.req.query('overwrite') === '1',
        size: length === undefined ? undefined : Number(length),
        signal: c.req.raw.signal,
      }
      const stream = c.req.raw.body as AsyncIterable<Uint8Array> | null
      return ok(receive(files, q, stream ?? empty()))
    }),
  )

  app.get('/api/v1/local-files', admin, (c) => reply(c, () => listLocal(c.req.query('path'))))
  app.use(TRANSFERS, admin)
  app.use(`${TRANSFERS}/*`, admin)
  app.get(TRANSFERS, (c) => reply(c, () => s.transfers.list()))
  app.post(TRANSFERS, (c) => body(c, TransferCreate, (q) => s.transfers.create(q)))
  app.post(`${TRANSFERS}/check`, (c) => body(c, TransferCheck, (q) => s.transfers.check(q)))
  app.post(`${TRANSFERS}/:id`, (c) => body(c, TransferAction, (q) => s.transfers.act(c.req.param('id'), q)))
  app.delete(`${TRANSFERS}/:id`, (c) => reply(c, () => s.transfers.cancel(c.req.param('id'))))
}

async function* empty(): AsyncGenerator<Uint8Array> {}
const ok = (p: Promise<void>) => p.then(() => ({ ok: true }))

/** 운영 서버의 폴더는 이름을 적어야 지운다. 화면이 묻지 않고 보낸 요청도 여기서 막는다. */
async function confirmed(files: RemoteFiles, q: { paths: string[]; confirm?: string | undefined }): Promise<void> {
  for (const path of q.paths) {
    if ((await files.lstat(path))?.kind !== 'dir') continue
    const name = path.replace(/\/+$/, '').split('/').pop()!
    if (q.confirm?.normalize('NFC') !== name.normalize('NFC'))
      throw refuse('denied', '운영 서버의 폴더는 이름을 적어야 지운다')
    return
  }
}

async function listRemote(files: RemoteFiles, path: string): Promise<FolderListing> {
  const real = await files.realpath(path)
  const items = await files.list(real)
  const entries = await Promise.all(
    items.map(async ({ name, kind, size, modifiedAt, mode }): Promise<RemoteEntry> => {
      const base = { name, kind, size, modifiedAt, mode }
      if (kind !== 'link') return base
      const target = await files.stat(joinPath(real, name)).catch(() => undefined)
      return target ? { ...base, target: target.kind === 'link' ? 'other' : target.kind } : base
    }),
  )
  return { path: real, ...(real === '/' ? {} : { parent: parentOf(real) }), entries }
}
