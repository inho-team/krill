import * as z from 'zod'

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
export type FileEntry = { name: string; dir: boolean; link: boolean }
/** binary면 내용 없이 바이너리 파일임만 알린다. */
export type FileContent = { path: string; content: string; truncated: boolean; size: number; binary?: boolean }

const paths = z.array(z.string().min(1)).min(1)
const commitId = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)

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
