import * as z from 'zod'

const commitId = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)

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
  /** 아직 풀지 않은 충돌(merge·rebase·cherry-pick 중). */
  conflict?: boolean
}
/** 워크트리의 변경 상태. branch가 null이면 HEAD가 분리돼 있다. */
export type GitStatus = {
  branch: string | null
  head: string | null
  hasUpstream: boolean
  ahead: number
  behind: number
  changes: GitChange[]
  /** 진행 중인 merge·rebase 같은 작업(orca 값 그대로, 없으면 'unknown'). */
  operation: string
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
export type FileEntry = { name: string; dir: boolean; link: boolean }
/** binary면 내용 없이 바이너리 파일임만 알린다. */
export type FileContent = { path: string; content: string; truncated: boolean; size: number; binary?: boolean }

const paths = z.array(z.string().min(1)).min(1)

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
  z.object({ op: z.literal('rebaseOnto'), commitId }),
])
export type GitAction = z.infer<typeof GitAction>
export const GitActionRequest = z.object({ worktree: z.string().min(1), action: GitAction })
export type GitActionRequest = z.infer<typeof GitActionRequest>
/** 동작 결과. note는 성공했지만 알려야 할 것(예: pull 뒤 stash에 남은 변경). */
export type GitActionResult = { ok: true; note?: string }
