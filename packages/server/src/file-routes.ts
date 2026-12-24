import { SAFE_WRITE_CAPABILITY } from '@pitter/orca-client'
import { WriteFileRequest, type ApiError, type FileContent } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { settled } from './cli-messages.js'
import type { HostsService } from './hosts-service.js'
import { toApiError } from './http.js'

type Host = ReturnType<HostsService['gitFor']>
const BASE = '/api/v1/hosts/:id/files'

/** 워크트리 파일 REST. 바꾸는 요청의 경로는 상대 경로만 받는다(FilePath). */
export function mountWorktreeFileRoutes(app: Hono, hosts: HostsService): void {
  const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies ApiError, 400)
  const answer = async (c: Context, run: () => Promise<object>) => {
    try {
      return c.json(await run())
    } catch (e) {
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
  change('write', 'files.writeIfUnchanged', WriteFileRequest, (h, { worktree, ...a }) =>
    h.files.write(h.conn, worktree, a),
  )
}
