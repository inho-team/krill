import * as z from 'zod'

export const TreeTerminal = z.object({
  id: z.string(),
  title: z.string(),
  /** 셸이 끝나 마지막 화면만 남았다(krill 데몬 터미널). */
  ended: z.literal(true).optional(),
})
/** orca에서 워크트리에 연결한 이슈나 PR. key는 `#12`나 `ENG-3`처럼 짧게 부르는 이름이다. */
export const TreeLink = z.object({
  kind: z.enum(['issue', 'pr']),
  key: z.string(),
  url: z.string(),
  title: z.string().optional(),
})
export type TreeLink = z.infer<typeof TreeLink>
export const TreeWorktree = z.object({
  id: z.string(),
  branch: z.string(),
  /** 원본 경로를 노출하지 않고 새 파일의 기본 줄바꿈을 정한다. */
  windowsPath: z.literal(true).optional(),
  isMain: z.boolean(),
  displayName: z.string(),
  /** 이 워크트리를 만든 부모(orca에 기록된 관계만). 같은 기기의 다른 저장소일 수도, 목록에 없을 수도 있다. */
  parentId: z.string().optional(),
  /** orca에서 즐겨찾기로 고정했다. */
  pinned: z.literal(true).optional(),
  links: z.array(TreeLink).optional(),
  terminals: z.array(TreeTerminal),
})
export const TreeRepo = z.object({
  id: z.string(),
  name: z.string(),
  /** 저장소가 아니라, 지금 목록에서 워크트리를 찾지 못한 krill 데몬 터미널 묶음이다. */
  kind: z.literal('krill').optional(),
  /** 일반 폴더에는 Git 명령을 보내지 않는다. */
  folderOnly: z.literal(true).optional(),
  /** orca의 저장소 그룹. */
  group: z.object({ id: z.string(), name: z.string() }).optional(),
  worktrees: z.array(TreeWorktree),
})
export type TreeTerminal = z.infer<typeof TreeTerminal>
export type TreeWorktree = z.infer<typeof TreeWorktree>
export type TreeRepo = z.infer<typeof TreeRepo>
