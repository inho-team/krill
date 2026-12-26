import * as z from 'zod'

export type FileEntry = { name: string; dir: boolean; link: boolean }
/** With binary, only reports that it is a binary file, without contents. */
export type FileContent = {
  path: string
  content: string
  truncated: boolean
  size: number
  binary?: boolean
  /** Only on files that can be edited. Returned as is when saving, so that a file changed in the meantime is not overwritten. */
  version?: string
  /** Why it cannot be edited although the text is intact. encoding: not UTF-8. update: orca on that device does not know conditional saving. */
  locked?: 'encoding' | 'update'
}

/**
 * One page of a text file, cut at the end of a line. With next, reading continues from that byte.
 * With binary, it is not text, so there are no contents.
 */
export type TextPage = { content: string; size: number; next?: number; binary?: true }

/** Relative path inside the worktree. Paths that lead outside and folders used by git are not accepted. */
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
  }, 'Not a relative path inside the worktree.')

export const WriteFileRequest = z
  .object({
    worktree: z.string().min(1),
    path: FilePath,
    content: z.string().max(2_000_000),
    version: z.string().min(1).max(64),
    /** If the file was deleted in the meantime, creates it again. */
    recreate: z.literal(true).optional(),
  })
  .strict()
export const FormatFileRequest = WriteFileRequest.pick({ worktree: true, path: true, content: true })
export type FormatFileRequest = z.infer<typeof FormatFileRequest>
export type FormatFileResult = { kind: 'skipped' } | { kind: 'formatted'; text: string }
export type WriteFileRequest = z.infer<typeof WriteFileRequest>
/** With conflict, it was not saved. */
export type WriteFileResult =
  { state: 'saved'; version: string } | { state: 'conflict'; reason: 'changed' | 'missing' | 'not-utf8' }

const worktree = z.string().min(1)
/** Creates an empty file. Missing folders are created too, and it is refused if the file already exists. */
export const CreateFileRequest = z.object({ worktree, path: FilePath }).strict()
export type CreateFileRequest = z.infer<typeof CreateFileRequest>
/** Changes the path of a file or folder. Does not move to a place that already exists. */
export const RenameFileRequest = z.object({ worktree, from: FilePath, to: FilePath }).strict()
export type RenameFileRequest = z.infer<typeof RenameFileRequest>
/** Deletes without going through the trash. With folder false, folders are not deleted. */
export const DeleteFileRequest = z.object({ worktree, path: FilePath, folder: z.boolean() }).strict()
export type DeleteFileRequest = z.infer<typeof DeleteFileRequest>

/** With exists, the name already exists and nothing was changed. */
export type ChangeFileResult = { state: 'done' | 'exists' }

/** Files found by name (closest first). */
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
/** The matching line. For a long line, only the part around the match. */
export type TextMatch = { line: number; before: string; match: string; after: string }
/** With truncated, there are more results. With badPattern, the regular expression is wrong and nothing was searched. */
export type FoundText = {
  files: { path: string; matches: TextMatch[] }[]
  total: number
  truncated: boolean
  badPattern?: true
}
