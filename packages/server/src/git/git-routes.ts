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
    throw new BadRequest('The encoding setting of the file to compare is not valid.')
  return diffEncodingOptions(parsed.data, guess !== '0')
}
type Git = ReturnType<HostsService['gitFor']>

/** Marks git leaves where there is a conflict. The middle `=======` may be an underline in text, so it is not checked. */
const MARKER = /^(<{7}|>{7})( |\r?$)/m

/** Resolves one conflict. Reads the file first so that a file with marks left is not marked resolved. */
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
 * REST for the Git panel. Worktree ids contain `::`, `/` and spaces, so they come in the query (worktree=) instead of the path.
 * Phones (external) use the same routes (committing from the mobile Changes screen).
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
          if (!body.success) throw new BadRequest('The git action is not in the right format.')
          worktree = body.data.worktree
          action = body.data.action
        }
        if (!worktree) throw new BadRequest('worktree is required.')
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
        { code: 'bad_request', message: 'Check the workspace and the draft request.' } satisfies ApiError,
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
        throw new BadRequest('Check the file path or commit ID.')
      return g.git.blame(g.conn, wt, path(c), known)
    }),
  )
  app.get(
    `${base}/git/diff`,
    handle((g, c, wt) => {
      if (!path(c)) throw new BadRequest('path is required.')
      return g.git.diff(g.conn, wt, path(c), c.req.query('staged') === '1', readDiffEncoding(c))
    }),
  )
  app.get(
    `${base}/git/compare`,
    handle(async (g, c, wt) => {
      const upstream = c.req.query('upstream')
      if (upstream && !isWorktreeName(upstream)) throw new BadRequest('Check the upstream branch name.')
      const chosen = c.req.query('base') || (await hosts.defaultBase(c.req.param('id')!, wt, upstream))
      if (!chosen) return { state: 'blocked', base: null, reason: 'no-base' } satisfies GitCompare
      return g.git.compare(g.conn, wt, chosen)
    }),
  )
  app.get(
    `${base}/git/compare/diff`,
    handle((g, c, wt) => {
      const points = GitComparePoints.safeParse(c.req.query())
      if (!path(c) || !points.success) throw new BadRequest('path and the compared commits are required.')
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
      return c.json(
        { code: 'bad_request', message: 'The paths to check are not in the right format.' } satisfies ApiError,
        400,
      )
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
      return c.json(
        { code: 'bad_request', message: 'The conflict resolution is not in the right format.' } satisfies ApiError,
        400,
      )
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
      return c.json(
        { code: 'bad_request', message: 'The files to discard are not in the right format.' } satisfies ApiError,
        400,
      )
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
