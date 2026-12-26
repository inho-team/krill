import * as z from 'zod'
import { FilePath } from './files.js'

const commitId = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)

export type CommitDraft =
  | { kind: 'ready'; title: string; description: string; agent?: string }
  | { kind: 'disabled' | 'unavailable' | 'canceled' | 'failed' }
export const CommitDraftRequest = z.strictObject({ worktree: z.string().min(1).max(8192), confirmed: z.literal(true) })

export const GitBlameHead = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?(\+shallow)?$/)
export const GitBlame = z.union([
  z.object({ kind: z.enum(['untracked', 'too-large', 'unavailable', 'unchanged']) }),
  z
    .object({
      kind: z.literal('ready'),
      headOid: GitBlameHead,
      headText: z.string(),
      commits: z.array(
        z.object({
          oid: commitId,
          author: z.string(),
          authorEmail: z.string(),
          authorTime: z.int(),
          summary: z.string(),
        }),
      ),
      ranges: z.array(z.int().nonnegative()),
    })
    .refine(({ ranges, headText, commits }) => {
      if (ranges.length % 3) return false
      let end = 0
      const lines = headText.split('\n').length - Number(headText.endsWith('\n'))
      for (let i = 0; i < ranges.length; i += 3) {
        const start = ranges[i]!,
          count = ranges[i + 1]!
        if (start <= end || !count || ranges[i + 2]! >= commits.length) return false
        end = start + count - 1
        if (end > lines) return false
      }
      return true
    }),
])
export type GitBlame = z.infer<typeof GitBlame>

/** Ways to resolve a conflict. resolved: with the current file contents, keep: keep the file, delete: delete the file. */
export const ConflictFix = z.enum(['resolved', 'keep', 'delete'])
export type ConflictFix = z.infer<typeof ConflictFix>
/** Operations that can stop at a conflict. */
export const PausedOperation = z.enum(['merge', 'rebase', 'cherry-pick', 'revert'])
export type PausedOperation = z.infer<typeof PausedOperation>

/** Status letters of changed files. U is a new untracked file. */
export type GitChangeStatus = 'M' | 'A' | 'D' | 'R' | 'C' | 'U'
export type GitArea = 'staged' | 'unstaged' | 'untracked'
export type GitChange = {
  path: string
  status: GitChangeStatus
  area: GitArea
  oldPath?: string
  added?: number
  removed?: number
  /** Ways to choose from while the conflict is unresolved. If empty, it cannot be resolved here (submodules and so on). */
  conflict?: ConflictFix[]
}
/** State of changes in the worktree. With branch null, HEAD is detached. */
export type GitStatus = {
  branch: string | null
  head: string | null
  upstreamName?: string
  upstreamOid?: string
  hasUpstream: boolean
  ahead: number
  behind: number
  changes: GitChange[]
  /** An operation in progress, such as a merge or rebase (value from orca as is, 'unknown' if absent). */
  operation: string
  /** Which operation is stopped. Used to confirm and abort. With null, the device could not find out; old versions of orca do not give it. */
  run?: string | null
  /** changes is not complete because there are too many or git could not read them. */
  incomplete?: true
}
export type GitRefKind = 'head' | 'local' | 'remote' | 'tag'
export type GitRef = { name: string; kind: GitRefKind }
/** One commit. Author names and emails are left out so that they do not end up on screen or in logs. */
export type GitCommit = {
  id: string
  shortId: string
  parents: string[]
  subject: string
  message: string
  time: number
  refs: GitRef[]
}
export type GitHistory = { commits: GitCommit[]; hasMore: boolean }
export type GitBranch = { name: string; kind: 'local' | 'remote'; current: boolean }
export type GitDiff = { kind: 'text'; original: string; modified: string } | { kind: 'binary'; tooLarge: boolean }
/** Changes committed after branching off the base branch. Uncommitted changes are not included. */
export type GitCompareFile = {
  path: string
  status: Exclude<GitChangeStatus, 'U'>
  oldPath?: string
  added?: number
  removed?: number
}
/** Why it cannot be compared. no-base: the default base of the repository could not be determined, so the user has to choose. */
export type GitCompareBlock = 'no-base' | 'invalid-base' | 'unborn-head' | 'no-merge-base' | 'loading' | 'error'
export type GitCompare =
  | { state: 'ready'; base: string; mergeBase: string; head: string; files: GitCompareFile[] }
  | { state: 'blocked'; base: string | null; reason: GitCompareBlock; message?: string }
/** The two points compared. When opening a file, the values from the comparison response are passed on as is. */
export const GitComparePoints = z.object({ mergeBase: commitId, head: commitId })
export type GitComparePoints = z.infer<typeof GitComparePoints>
/** Changes that can be discarded. token is the state and contents at the time of checking. */
export type DiscardableChange = GitChange & { token: string }
export const DiscardRequest = z
  .object({
    worktree: z.string().min(1),
    files: z
      .array(
        z
          .object({ path: z.string().min(1), area: z.enum(['staged', 'unstaged', 'untracked']), token: z.string() })
          .strict(),
      )
      .min(1),
  })
  .strict()
export type DiscardRequest = z.infer<typeof DiscardRequest>
/** kept: files that were only unstaged because they still have working changes. With changed, nothing was discarded. */
export type DiscardResult = { state: 'discarded'; kept: string[] } | { state: 'changed'; files: DiscardableChange[] }

const paths = z.array(z.string().min(1)).min(1)

/** Paths to check for being ignored. This is asked every time a folder is expanded, so only the ignored ones come back. */
export const GitIgnoredRequest = z.object({ worktree: z.string().min(1), paths: paths.max(5000) }).strict()
export type GitIgnoredRequest = z.infer<typeof GitIgnoredRequest>
export type GitIgnored = { paths: string[] }

/** git actions sent by the screen. */
export const GitAction = z.discriminatedUnion('op', [
  z.object({ op: z.literal('stage'), paths }),
  z.object({ op: z.literal('unstage'), paths }),
  z.object({ op: z.literal('commit'), message: z.string().trim().min(1), push: z.boolean().optional() }),
  z.object({ op: z.literal('push') }),
  z.object({ op: z.literal('pull') }),
  z.object({ op: z.literal('fetch') }),
  z.object({ op: z.literal('switch'), name: z.string().min(1), kind: z.enum(['local', 'remote', 'new']) }),
  z.object({ op: z.literal('createBranch'), name: z.string().min(1), startPoint: commitId }),
  z.object({ op: z.literal('checkout'), commitId }),
  z.object({ op: z.literal('cherryPick'), commitId }),
  z.object({ op: z.literal('revert'), commitId }),
  /** base is a remote branch such as `origin/main`. orca does not accept commits or local branches. */
  z.object({ op: z.literal('rebaseOnto'), base: z.string().min(1) }),
  // Sends along the stopping point that the screen saw. If it changed in the meantime, nothing is done and note is stale.
  z.object({
    op: z.literal('continue'),
    operation: PausedOperation,
    head: commitId.nullable(),
    run: z.string().nullish(),
  }),
  z.object({ op: z.literal('abort'), operation: PausedOperation, run: z.string().min(1).optional() }),
])
export type GitAction = z.infer<typeof GitAction>
export const GitActionRequest = z.object({ worktree: z.string().min(1), action: GitAction })
export type GitActionRequest = z.infer<typeof GitActionRequest>
/** Without force, first checks whether conflict markers remain in the file. */
export const ResolveConflictRequest = z
  .object({ worktree: z.string().min(1), path: FilePath, fix: ConflictFix, force: z.boolean() })
  .strict()
export type ResolveConflictRequest = z.infer<typeof ResolveConflictRequest>
/** markers: conflict markers remain. unchecked: it could not be read as text, so it was not checked. In both cases nothing was changed. */
export type ResolveConflictResult = { state: 'resolved' | 'markers' | 'unchecked' }
/** Result of an action. note is something to report despite success (such as changes left in the stash after a pull). */
export type GitActionResult = { ok: true; note?: string }
