import { CreateWorktree, type ApiError } from '@krill/protocol'
import { OrcaRpcError } from '@krill/orca-client'
import type { Context, Hono } from 'hono'
import { toApiError } from './http.js'
import type { WorktreeService } from './worktree-service.js'

const BASE = '/api/v1/hosts/:id/worktrees'

/** 워크트리 REST. 맥 창과 폰이 함께 쓴다. */
export function mountWorktreeRoutes(app: Hono, worktrees: WorktreeService): void {
  const refuse = (c: Context, status: 400 | 409, code: ApiError['code'], message: string) =>
    c.json({ code, message } satisfies ApiError, status)
  const failed = (c: Context, e: unknown) => {
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }

  app.get(`${BASE}/refs`, async (c) => {
    const repo = c.req.query('repo')
    if (!repo) return refuse(c, 400, 'bad_request', 'repo가 필요하다.')
    try {
      return c.json(await worktrees.refs(c.req.param('id'), repo, c.req.query('query') ?? ''))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.post(BASE, async (c) => {
    const body = CreateWorktree.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return refuse(c, 400, 'bad_request', '이름과 기준 브랜치가 필요하다.')
    try {
      return c.json(await worktrees.create(c.req.param('id'), body.data), 201)
    } catch (e) {
      // 확인만 부탁했는데 orca에 기록이 없다. 만들지 않았거나 기록이 지워졌다.
      if (body.data.replay && e instanceof OrcaRpcError && e.code === 'retry_not_replayable')
        return refuse(c, 409, 'request_gone', e.message)
      return failed(c, e)
    }
  })
}
