import { OrcaRpcError } from '@pitter/orca-client'
import {
  DiffEncoding,
  diffEncodingOptions,
  isWorktreeName,
  FilePath,
  CommitDraftRequest,
  GitBlameHead,
  DiscardRequest,
  ResolveConflictRequest,
  type ResolveConflictResult,
  GitActionRequest,
  type GitIgnored,
  GitIgnoredRequest,
  type DiscardResult,
  GitComparePoints,
  type ApiError,
  type GitAction,
  type GitCompare,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { settled } from '../shared/errors.js'
import { discard, discardable, DiscardChanged } from './discard.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

function readDiffEncoding(c: Context) {
  const id = c.req.query('fileEncoding')
  const guess = c.req.query('guessFileEncoding')
  if (id === undefined && guess === undefined) return undefined
  const parsed = DiffEncoding.safeParse(id ?? 'utf8')
  if (!parsed.success || (guess !== undefined && guess !== '0' && guess !== '1'))
    throw new BadRequest('비교할 파일의 인코딩 설정이 잘못되었습니다.')
  return diffEncodingOptions(parsed.data, guess !== '0')
}
type Git = ReturnType<HostsService['gitFor']>

/** git이 충돌한 곳에 남기는 표시. 가운데 `=======`는 글의 밑줄일 수 있어 보지 않는다. */
const MARKER = /^(<{7}|>{7})( |\r?$)/m

/** 충돌 하나를 푼다. 표시가 남은 파일을 해결됨으로 만들지 않게 먼저 읽어 본다. */
async function resolveConflict(g: Git, a: ResolveConflictRequest): Promise<ResolveConflictResult> {
  if (a.fix === 'resolved' && !a.force) {
    const file = await g.files.read(g.conn, a.worktree, a.path).catch((e: unknown) => {
      if (e instanceof OrcaRpcError) return undefined
      throw e
    })
    if (!file || file.truncated || file.binary) return { state: 'unchecked' }
    if (MARKER.test(file.content)) return { state: 'markers' }
  }
  await g.git.resolve(g.conn, a.worktree, a.path, a.fix).catch((e: unknown) => {
    throw settled('git.resolveConflict', e)
  })
  return { state: 'resolved' }
}

class BadRequest extends Error {}

/**
 * Git 패널 REST. 워크트리 id는 `::`·`/`·공백이 섞여 있어 경로 대신 쿼리(worktree=)로 받는다.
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
  app.post(`${base}/git/commit-draft`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = CommitDraftRequest.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json(
        { code: 'bad_request', message: '작업 공간과 초안 생성 요청을 확인하세요.' } satisfies ApiError,
        400,
      )
    try {
      const g = hosts.gitFor(c.req.param('id'))
      return c.json(await g.git.commitDraft(g.conn, parsed.data.worktree))
    } catch (e) {
      const { body, status } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.get(
    `${base}/git/blame`,
    handle((g, c, wt) => {
      const known = c.req.query('knownHeadOid')
      if (!FilePath.safeParse(path(c)).success || (known !== undefined && !GitBlameHead.safeParse(known).success))
        throw new BadRequest('파일 경로나 커밋 ID를 확인하세요.')
      return g.git.blame(g.conn, wt, path(c), known)
    }),
  )
  app.get(
    `${base}/git/diff`,
    handle((g, c, wt) => {
      if (!path(c)) throw new BadRequest('path가 필요하다.')
      return g.git.diff(g.conn, wt, path(c), c.req.query('staged') === '1', readDiffEncoding(c))
    }),
  )
  app.get(
    `${base}/git/compare`,
    handle(async (g, c, wt) => {
      const upstream = c.req.query('upstream')
      if (upstream && !isWorktreeName(upstream)) throw new BadRequest('업스트림 브랜치 이름을 확인하세요.')
      const chosen = c.req.query('base') || (await hosts.defaultBase(c.req.param('id')!, wt, upstream))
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
      return g.git.compareDiff(
        g.conn,
        wt,
        { ...points.data, path: path(c), ...(oldPath ? { oldPath } : {}) },
        readDiffEncoding(c),
      )
    }),
  )
  app.post(
    `${base}/git/action`,
    handle((g, _c, wt, action) => g.git.act(g.conn, wt, action!), true),
  )
  app.post(`${base}/git/ignored`, async (c) => {
    const body = GitIgnoredRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '확인할 경로 형식이 맞지 않다.' } satisfies ApiError, 400)
    try {
      const g = hosts.gitFor(c.req.param('id'))
      return c.json({ paths: await g.git.ignored(g.conn, body.data.worktree, body.data.paths) } satisfies GitIgnored)
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.post(`${base}/git/resolve`, async (c) => {
    const body = ResolveConflictRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: '충돌 해결 형식이 맞지 않다.' } satisfies ApiError, 400)
    try {
      return c.json(await resolveConflict(hosts.gitFor(c.req.param('id')), body.data))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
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
}
