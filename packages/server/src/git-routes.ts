import {
  DiscardRequest,
  GitActionRequest,
  type DiscardResult,
  GitComparePoints,
  type ApiError,
  type GitAction,
  type GitCompare,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { discard, discardable, DiscardChanged } from './discard.js'
import type { HostsService } from './hosts-service.js'
import { toApiError } from './http.js'

type Git = ReturnType<HostsService['gitFor']>

class BadRequest extends Error {}

/**
 * Git·Files 패널 REST. 워크트리 id는 `::`·`/`·공백이 섞여 있어 경로 대신 쿼리(worktree=)로 받는다.
 * 폰(외부)도 같은 경로를 쓴다(모바일 Changes 화면에서 커밋한다).
 */
export function mountGitRoutes(app: Hono, hosts: HostsService): void {
  const handle =
    (run: (g: Git, c: Context, worktree: string, action?: GitAction) => Promise<unknown>, post = false) =>
    async (c: Context) => {
      try {
        const g = hosts.gitFor(c.req.param('id')!)
        let worktree = c.req.query('worktree')
        let action: GitAction | undefined
        if (post) {
          const body = GitActionRequest.safeParse(await c.req.json().catch(() => null))
          if (!body.success) throw new BadRequest('git 동작 형식이 맞지 않다.')
          worktree = body.data.worktree
          action = body.data.action
        }
        if (!worktree) throw new BadRequest('worktree가 필요하다.')
        return c.json((await run(g, c, worktree, action)) as object)
      } catch (e) {
        if (e instanceof BadRequest) return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
        const { status, body } = toApiError(e)
        return c.json(body, status)
      }
    }
  const path = (c: Context) => c.req.query('path') ?? ''
  const base = '/api/v1/hosts/:id'
  app.get(
    `${base}/git/status`,
    handle((g, _c, wt) => g.git.status(g.conn, wt)),
  )
  app.get(
    `${base}/git/history`,
    handle((g, c, wt) =>
      g.git.history(g.conn, wt, { limit: Number(c.req.query('limit') ?? 50) || 50, all: c.req.query('all') === '1' }),
    ),
  )
  app.get(
    `${base}/git/branches`,
    handle((g, _c, wt) => g.git.branches(g.conn, wt)),
  )
  app.get(
    `${base}/git/diff`,
    handle((g, c, wt) => {
      if (!path(c)) throw new BadRequest('path가 필요하다.')
      return g.git.diff(g.conn, wt, path(c), c.req.query('staged') === '1')
    }),
  )
  app.get(
    `${base}/git/compare`,
    handle(async (g, c, wt) => {
      const chosen = c.req.query('base') || (await hosts.defaultBase(c.req.param('id')!, wt))
      if (!chosen) return { state: 'blocked', base: null, reason: 'no-base' } satisfies GitCompare
      return g.git.compare(g.conn, wt, chosen)
    }),
  )
  app.get(
    `${base}/git/compare/diff`,
    handle((g, c, wt) => {
      const points = GitComparePoints.safeParse(c.req.query())
      if (!path(c) || !points.success) throw new BadRequest('path와 비교한 커밋이 필요하다.')
      const oldPath = c.req.query('oldPath')
      return g.git.compareDiff(g.conn, wt, { ...points.data, path: path(c), ...(oldPath ? { oldPath } : {}) })
    }),
  )
  app.post(
    `${base}/git/action`,
    handle((g, _c, wt, action) => g.git.act(g.conn, wt, action!), true),
  )
  app.get(
    `${base}/git/discard`,
    handle(async (g, _c, wt) => ({ files: await discardable(g.git, g.conn, wt) })),
  )
  app.post(`${base}/git/discard`, async (c) => {
    const body = DiscardRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '버릴 파일 형식이 맞지 않다.' } satisfies ApiError, 400)
    try {
      const g = hosts.gitFor(c.req.param('id'))
      return c.json({ state: 'discarded', ...(await discard(g.git, g.conn, body.data)) } satisfies DiscardResult)
    } catch (e) {
      if (e instanceof DiscardChanged) return c.json({ state: 'changed', files: e.files } satisfies DiscardResult)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.get(
    `${base}/files/list`,
    handle((g, c, wt) => g.files.list(g.conn, wt, path(c))),
  )
  app.get(
    `${base}/files/read`,
    handle((g, c, wt) => {
      if (!path(c)) throw new BadRequest('path가 필요하다.')
      return g.files.read(g.conn, wt, path(c))
    }),
  )
}
