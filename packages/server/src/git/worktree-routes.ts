import { PinWorktree, CreateWorktree, RemoveWorktree, type ApiError, type RemovalChanged } from '@pitter/protocol'
import { OrcaRpcError } from '@pitter/orca-client'
import type { Context, Hono } from 'hono'
import { toApiError } from '../shared/http.js'
import { WorktreeChanged, WorktreeRefused, type WorktreeService } from './worktree-service.js'

const BASE = '/api/v1/hosts/:id/worktrees'

/**
 * 워크트리 REST. 맥 창과 폰이 함께 쓴다.
 * unlocked: 원격 관리 잠금을 풀었는지. 외부 포트에서 잃을 것이 있는 워크트리를 지울 때 묻는다.
 */
export function mountWorktreeRoutes(
  app: Hono,
  worktrees: WorktreeService,
  unlocked: (c: Context) => boolean = () => true,
): void {
  const refuse = (c: Context, status: 400 | 403 | 404 | 409, code: ApiError['code'], message: string) =>
    c.json({ code, message } satisfies ApiError, status)
  const failed = (c: Context, e: unknown) => {
    if (e instanceof WorktreeChanged)
      return c.json({ code: 'conflict', message: e.message, check: e.check } satisfies RemovalChanged, 409)
    if (e instanceof WorktreeRefused) return refuse(c, e.code === 'not_found' ? 404 : 400, e.code, e.message)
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
    if (body.data.setup && body.data.setup !== 'skip' && !unlocked(c))
      return refuse(c, 403, 'locked', '관리 잠금을 해제하세요.')
    try {
      return c.json(await worktrees.create(c.req.param('id'), body.data), 201)
    } catch (e) {
      // 확인만 부탁했는데 orca에 기록이 없다. 만들지 않았거나 기록이 지워졌다.
      if (body.data.replay && e instanceof OrcaRpcError && e.code === 'retry_not_replayable')
        return refuse(c, 409, 'request_gone', e.message)
      return failed(c, e)
    }
  })
  app.post(`${BASE}/pin`, async (c) => {
    if (!unlocked(c)) return refuse(c, 403, 'locked', '관리 잠금을 해제하세요.')
    const body = PinWorktree.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return refuse(c, 400, 'bad_request', '워크트리와 고정 여부가 필요하다.')
    try {
      return c.json(await worktrees.pin(c.req.param('id'), body.data.worktree, body.data.pinned))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.get(`${BASE}/merged`, async (c) => {
    try {
      return c.json(await worktrees.merged(c.req.param('id')))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.get(`${BASE}/removal`, async (c) => {
    const worktree = c.req.query('worktree')
    if (!worktree) return refuse(c, 400, 'bad_request', 'worktree가 필요하다.')
    try {
      return c.json(await worktrees.checkRemoval(c.req.param('id'), worktree))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.post(`${BASE}/remove`, async (c) => {
    const body = RemoveWorktree.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return refuse(c, 400, 'bad_request', '지우기 요청 형식이 맞지 않다.')
    if (body.data.force && !unlocked(c)) return refuse(c, 403, 'locked', '원격 관리 잠금을 풀어야 한다.')
    try {
      return c.json(await worktrees.remove(c.req.param('id'), body.data))
    } catch (e) {
      return failed(c, e)
    }
  })
}
