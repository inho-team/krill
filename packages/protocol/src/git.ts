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

/** 충돌을 푸는 방법. resolved: 지금 파일 내용으로, keep: 파일을 남긴다, delete: 파일을 지운다. */
export const ConflictFix = z.enum(['resolved', 'keep', 'delete'])
export type ConflictFix = z.infer<typeof ConflictFix>
/** 충돌로 멈출 수 있는 작업. */
export const PausedOperation = z.enum(['merge', 'rebase', 'cherry-pick', 'revert'])
export type PausedOperation = z.infer<typeof PausedOperation>

/** 변경 파일 상태 글자. U는 추적하지 않는 새 파일이다. */
export type GitChangeStatus = 'M' | 'A' | 'D' | 'R' | 'C' | 'U'
export type GitArea = 'staged' | 'unstaged' | 'untracked'
export type GitChange = {
  path: string
  status: GitChangeStatus
  area: GitArea
  oldPath?: string
  added?: number
  removed?: number
  /** 아직 풀지 않은 충돌이면 고를 수 있는 방법. 비었으면 여기서 풀 수 없다(서브모듈 등). */
  conflict?: ConflictFix[]
}
/** 워크트리의 변경 상태. branch가 null이면 HEAD가 분리돼 있다. */
export type GitStatus = {
  branch: string | null
  head: string | null
  upstreamName?: string
  upstreamOid?: string
  hasUpstream: boolean
  ahead: number
  behind: number
  changes: GitChange[]
  /** 진행 중인 merge·rebase 같은 작업(orca 값 그대로, 없으면 'unknown'). */
  operation: string
  /** 멈춘 작업이 어느 것인지. 확인하고 그만두는 데 쓴다. null이면 기기가 알아내지 못했고, 옛 orca는 주지 않는다. */
  run?: string | null
  /** 변경이 너무 많거나 git이 읽지 못해 changes가 전부가 아니다. */
  incomplete?: true
}
export type GitRefKind = 'head' | 'local' | 'remote' | 'tag'
export type GitRef = { name: string; kind: GitRefKind }
/** 커밋 하나. 작성자 이름·이메일은 화면·로그에 남기지 않으려고 담지 않는다. */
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
/** 기준 브랜치와 갈라진 뒤 커밋한 변경. 커밋하지 않은 변경은 들지 않는다. */
export type GitCompareFile = {
  path: string
  status: Exclude<GitChangeStatus, 'U'>
  oldPath?: string
  added?: number
  removed?: number
}
/** 비교할 수 없는 이유. no-base: 저장소의 기본 기준을 정하지 못해 사용자가 골라야 한다. */
export type GitCompareBlock = 'no-base' | 'invalid-base' | 'unborn-head' | 'no-merge-base' | 'loading' | 'error'
export type GitCompare =
  | { state: 'ready'; base: string; mergeBase: string; head: string; files: GitCompareFile[] }
  | { state: 'blocked'; base: string | null; reason: GitCompareBlock; message?: string }
/** 비교한 두 지점. 파일을 열 때 비교 응답의 값을 그대로 넘긴다. */
export const GitComparePoints = z.object({ mergeBase: commitId, head: commitId })
export type GitComparePoints = z.infer<typeof GitComparePoints>
/** 버릴 수 있는 변경. token은 확인한 때의 상태와 내용이다. */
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
/** kept: 작업 중 변경이 남아 있어 스테이지에서 내리기만 한 파일. changed면 아무것도 버리지 않았다. */
export type DiscardResult = { state: 'discarded'; kept: string[] } | { state: 'changed'; files: DiscardableChange[] }

const paths = z.array(z.string().min(1)).min(1)

/** 무시되는지 물어볼 경로. 폴더를 펼칠 때마다 물으므로 답은 무시되는 것만 온다. */
export const GitIgnoredRequest = z.object({ worktree: z.string().min(1), paths: paths.max(5000) }).strict()
export type GitIgnoredRequest = z.infer<typeof GitIgnoredRequest>
export type GitIgnored = { paths: string[] }

/** 화면이 보내는 git 동작. */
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
  /** base는 `origin/main` 같은 원격 브랜치다. orca는 커밋이나 로컬 브랜치를 받지 않는다. */
  z.object({ op: z.literal('rebaseOnto'), base: z.string().min(1) }),
  // 화면이 본 멈춘 지점을 함께 보낸다. 그 사이 달라졌으면 아무것도 하지 않고 note가 stale이다.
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
/** force가 아니면 파일에 충돌 표시가 남았는지 먼저 본다. */
export const ResolveConflictRequest = z
  .object({ worktree: z.string().min(1), path: FilePath, fix: ConflictFix, force: z.boolean() })
  .strict()
export type ResolveConflictRequest = z.infer<typeof ResolveConflictRequest>
/** markers: 충돌 표시가 남았다. unchecked: 글로 읽지 못해 확인하지 못했다. 둘 다 아무것도 바꾸지 않았다. */
export type ResolveConflictResult = { state: 'resolved' | 'markers' | 'unchecked' }
/** 동작 결과. note는 성공했지만 알려야 할 것(예: pull 뒤 stash에 남은 변경). */
export type GitActionResult = { ok: true; note?: string }
