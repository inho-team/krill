import * as z from 'zod'

export type FileEntry = { name: string; dir: boolean; link: boolean }
/** binary면 내용 없이 바이너리 파일임만 알린다. */
export type FileContent = {
  path: string
  content: string
  truncated: boolean
  size: number
  binary?: boolean
  /** 고칠 수 있는 파일에만 있다. 저장할 때 그대로 돌려주면 그 사이 바뀐 파일을 덮어쓰지 않는다. */
  version?: string
  /** 글이 온전한데도 고칠 수 없는 이유. encoding: UTF-8이 아니다. update: 그 기기의 orca가 조건부 저장을 모른다. */
  locked?: 'encoding' | 'update'
}

/** 워크트리 안의 상대 경로. 밖으로 나가는 경로와 git이 쓰는 폴더는 받지 않는다. */
export const FilePath = z
  .string()
  .max(4096)
  .refine((path) => {
    const parts = path.split(/[\\/]/)
    return (
      !/^[a-z]:/i.test(path) &&
      !path.includes('\0') &&
      parts.every((p) => p !== '' && p !== '.' && p !== '..') &&
      parts[0]!.toLowerCase() !== '.git'
    )
  }, '워크트리 안의 상대 경로가 아니다.')

export const WriteFileRequest = z
  .object({
    worktree: z.string().min(1),
    path: FilePath,
    content: z.string().max(2_000_000),
    version: z.string().min(1).max(64),
    /** 그 사이 지워진 파일이면 다시 만든다. */
    recreate: z.literal(true).optional(),
  })
  .strict()
export type WriteFileRequest = z.infer<typeof WriteFileRequest>
/** conflict면 저장하지 않았다. */
export type WriteFileResult =
  { state: 'saved'; version: string } | { state: 'conflict'; reason: 'changed' | 'missing' | 'not-utf8' }
