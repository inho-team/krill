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

/**
 * 글 파일의 한 쪽. 줄이 끝나는 곳에서 자른다. next가 있으면 그 바이트부터 더 읽는다.
 * binary면 글이 아니어서 내용이 없다.
 */
export type TextPage = { content: string; size: number; next?: number; binary?: true }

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
export const FormatFileRequest = WriteFileRequest.pick({ worktree: true, path: true, content: true })
export type FormatFileRequest = z.infer<typeof FormatFileRequest>
export type FormatFileResult = { kind: 'skipped' } | { kind: 'formatted'; text: string }
export type WriteFileRequest = z.infer<typeof WriteFileRequest>
/** conflict면 저장하지 않았다. */
export type WriteFileResult =
  { state: 'saved'; version: string } | { state: 'conflict'; reason: 'changed' | 'missing' | 'not-utf8' }

const worktree = z.string().min(1)
/** 빈 파일을 만든다. 없는 폴더는 함께 만들고, 이미 있으면 거절한다. */
export const CreateFileRequest = z.object({ worktree, path: FilePath }).strict()
export type CreateFileRequest = z.infer<typeof CreateFileRequest>
/** 파일이나 폴더의 경로를 바꾼다. 이미 있는 곳으로는 옮기지 않는다. */
export const RenameFileRequest = z.object({ worktree, from: FilePath, to: FilePath }).strict()
export type RenameFileRequest = z.infer<typeof RenameFileRequest>
/** 휴지통을 거치지 않고 지운다. folder가 false면 폴더는 지우지 않는다. */
export const DeleteFileRequest = z.object({ worktree, path: FilePath, folder: z.boolean() }).strict()
export type DeleteFileRequest = z.infer<typeof DeleteFileRequest>

/** exists면 그 이름이 이미 있어 아무것도 바꾸지 않았다. */
export type ChangeFileResult = { state: 'done' | 'exists' }

/** 이름으로 찾은 파일(가까운 순). */
export type FoundFiles = { files: { path: string; binary: boolean }[]; truncated: boolean }
export const SearchTextRequest = z
  .object({
    worktree,
    query: z.string().min(1).max(1000),
    caseSensitive: z.boolean(),
    wholeWord: z.boolean(),
    regex: z.boolean(),
  })
  .strict()
export type SearchTextRequest = z.infer<typeof SearchTextRequest>
/** 맞은 줄. 긴 줄은 맞은 곳 둘레만 온다. */
export type TextMatch = { line: number; before: string; match: string; after: string }
/** truncated면 결과가 더 있다. badPattern이면 정규식이 틀려 찾지 않았다. */
export type FoundText = {
  files: { path: string; matches: TextMatch[] }[]
  total: number
  truncated: boolean
  badPattern?: true
}
