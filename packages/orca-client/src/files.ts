import type {
  ChangeFileResult,
  FormatFileResult,
  FileContent,
  FileEntry,
  FoundFiles,
  FoundText,
  SearchTextRequest,
  WriteFileResult,
} from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError, transportError } from './errors.js'
import { orca } from './orca-runtime.js'
import { UnexpectedOrcaResponse } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const DirShape = z.array(z.object({ name: z.string(), isDirectory: z.boolean(), isSymlink: z.boolean() }).passthrough())
const ReadShape = z
  .object({ relativePath: z.string(), content: z.string(), truncated: z.boolean(), byteLength: z.number() })
  .passthrough()

const WriteShape = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }).passthrough(),
  z.object({ ok: z.literal(false), diskConflict: z.enum(['changed', 'missing', 'not-utf8']) }).passthrough(),
])

const ChunkShape = z
  .object({ contentBase64: z.string(), bytesRead: z.number(), eof: z.boolean(), size: z.number() })
  .passthrough()
  .refine((r) => Buffer.byteLength(r.contentBase64, 'base64') === r.bytesRead, {
    path: ['bytesRead'],
    message: 'does not match the length of contentBase64',
  })
/** A range read for a preview. version changes when the file changes. */
export type DocChunk = { bytes: Uint8Array; size: number; version: string }
/** denied: outside the document's folder, so it needs separate permission. update: the device's orca does not know preview reads. */
export type DocRefusal = 'denied' | 'too_large' | 'missing' | 'changed' | 'update'
const DocChunkShape = z
  .object({ contentBase64: z.string(), size: z.number(), mtimeMs: z.number(), ctimeMs: z.number() })
  .passthrough()
const DOC_REFUSALS: [RegExp, DocRefusal][] = [
  [/doc_preview_path_unauthorized/, 'denied'],
  [/file_too_large/, 'too_large'],
  [/ENOENT|ENOTDIR|EISDIR|Not a regular file/, 'missing'],
  [/changed while it was loading/, 'changed'],
]

/** Maximum number of bytes orca gives at once. */
export const FILE_CHUNK_BYTES = 512 * 1024
/** orca reports missing files and folders only by message, without a code. */
const NO_FILE = /ENOENT|Not a regular file/

const OkShape = z.object({ ok: z.literal(true) }).passthrough()
const FoundShape = z
  .object({
    files: z.array(z.object({ relativePath: z.string(), kind: z.enum(['text', 'binary']) }).passthrough()),
    truncated: z.boolean(),
  })
  .passthrough()
const SearchShape = z
  .object({
    files: z.array(
      z
        .object({
          relativePath: z.string(),
          matches: z.array(
            z
              .object({
                line: z.number(),
                column: z.number(),
                matchLength: z.number(),
                lineContent: z.string(),
                displayColumn: z.number().optional(),
                displayMatchLength: z.number().optional(),
              })
              .passthrough(),
          ),
        })
        .passthrough(),
    ),
    totalMatches: z.number(),
    truncated: z.boolean(),
  })
  .passthrough()
/** Maximum number of name search results orca gives at once. */
const FIND_LIMIT = 32
/** The message when the device's rg could not read the regular expression. */
const BAD_PATTERN = /regex parse error|regex could not be compiled/
/** Receives only as much as can be scanned on one screen. Beyond that it is truncated. */
const MATCH_LIMIT = 500
/** orca on Windows gives search results with \\. Changed to / like other responses. */
const slashes = (path: string) => path.replaceAll('\\', '/')

/** orca reports an existing name only by message, without a code. */
const unlessExists = (done: Promise<unknown>): Promise<ChangeFileResult> =>
  done.then(
    () => ({ state: 'done' }),
    (e: unknown) => {
      if (e instanceof OrcaRpcError && e.message.endsWith('already exists in this location')) return { state: 'exists' }
      throw e
    },
  )

/** Only orca versions with this feature refuse files that changed in the meantime or are not UTF-8. Without it, nothing is saved. */
export const SAFE_WRITE_CAPABILITY = 'files.write.identical-noop.v1'

/**
 * A request that changes files. SendOutcomeUnknown if delivery is unknown.
 * orca makes remote requests state where the worktree is. As with reads, only worktrees on that device are handled.
 */
const change = <T>(conn: OrcaConnection, method: string, worktreeId: string, params: object, shape: z.ZodType<T>) =>
  callOrca(conn, method, { worktree: `id:${worktreeId}`, expectedExecutionHostId: 'local', ...params }, shape, {
    timeoutMs: 30_000,
  }).catch((e: unknown) => {
    throw e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse ? e : transportError(method, e)
  })

/** Worktree files. Saving uses only files.writeIfUnchanged, which writes only if the file has not changed since it was read. */
export const orcaFiles = {
  list: async (conn: OrcaConnection, worktreeId: string, path: string): Promise<FileEntry[]> =>
    (await callOrca(conn, 'files.readDir', { worktree: `id:${worktreeId}`, relativePath: path }, DirShape)).map(
      (e) => ({ name: e.name, dir: e.isDirectory, link: e.isSymlink }),
    ),
  read: async (conn: OrcaConnection, worktreeId: string, path: string): Promise<FileContent> => {
    let r: z.infer<typeof ReadShape>
    try {
      r = await callOrca(conn, 'files.read', { worktree: `id:${worktreeId}`, relativePath: path }, ReadShape)
    } catch (e) {
      // orca does not read binary files and refuses them with binary_file.
      if (e instanceof OrcaRpcError && e.message.includes('binary_file'))
        return { path, content: '', truncated: false, size: 0, binary: true }
      throw e
    }
    const file = { path: r.relativePath, content: r.content, truncated: r.truncated, size: r.byteLength }
    if (r.truncated) return file
    // Unreadable bytes arrive as U+FFFD. The original text is unknown, so it is not edited.
    if (r.content.includes('\uFFFD')) return { ...file, locked: 'encoding' }
    return { ...file, version: orca.getDiskBaselineSignature(r.content) }
  },
  // Orca reads the command to run and the target patterns directly from the project.
  format: async (
    conn: OrcaConnection,
    worktreeId: string,
    a: { path: string; content: string },
  ): Promise<FormatFileResult> => {
    const result = await change(
      conn,
      'files.formatText',
      worktreeId,
      { relativePath: a.path, content: a.content },
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('skipped') }),
        z.object({ kind: z.literal('formatted'), text: z.string().max(524288) }),
      ]),
    )
    if (result.kind === 'formatted' && a.content.trim() && !result.text.trim())
      throw new Error('The formatter returned empty text.')
    return result
  },
  /**
   * Reads a range of a file as raw bytes. Used for images, PDFs, videos and the later parts of large text.
   * length is at most FILE_CHUNK_BYTES. undefined if the file does not exist or is a folder.
   */
  chunk: async (
    conn: OrcaConnection,
    worktreeId: string,
    a: { path: string; offset: number; length: number },
    signal?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; size: number } | undefined> => {
    const params = { worktree: `id:${worktreeId}`, relativePath: a.path, offset: a.offset, length: a.length }
    const r = await callOrca(conn, 'files.readChunk', params, ChunkShape, { timeoutMs: 30_000, signal }).catch(
      (e: unknown) => {
        if (e instanceof OrcaRpcError && NO_FILE.test(e.message)) return undefined
        throw e
      },
    )
    if (!r) return undefined
    return { bytes: Buffer.from(r.contentBase64, 'base64'), size: r.size }
  },
  /**
   * A range of a previewed document or a file it uses. Gives only files in entry's folder (only entry itself if it is at the worktree root) and in roots.
   * That device itself checks and refuses anything outside, including symbolic links that point outside.
   */
  docChunk: async (
    conn: OrcaConnection,
    worktreeId: string,
    a: { path: string; entry: string; roots: string[]; offset: number; length: number },
    signal?: AbortSignal,
  ): Promise<DocChunk | DocRefusal> => {
    const folder = a.entry.split('/').slice(0, -1).join('/')
    const params = {
      worktree: `id:${worktreeId}`,
      relativePath: a.path,
      entryRelativePath: a.entry,
      implicitRootRelativePath: folder || null,
      authorizedRootRelativePaths: a.roots,
      offset: a.offset,
      length: a.length,
      media: true,
      streamHtml: true,
    }
    try {
      const r = await callOrca(conn, 'files.readDocPreviewChunk', params, DocChunkShape, { timeoutMs: 30_000, signal })
      return { bytes: Buffer.from(r.contentBase64, 'base64'), size: r.size, version: `${r.mtimeMs}/${r.ctimeMs}` }
    } catch (e) {
      if (!(e instanceof OrcaRpcError)) throw e
      if (e.code === 'method_not_found') return 'update'
      const known = DOC_REFUSALS.find(([text]) => text.test(e.message))
      if (known) return known[1]
      throw e
    }
  },
  /** Writes only if the file has not changed since version was read. Sending the same text again gives the same result. */
  write: async (
    conn: OrcaConnection,
    worktreeId: string,
    a: { path: string; content: string; version: string; recreate?: boolean | undefined },
  ): Promise<WriteFileResult> => {
    const r = await change(
      conn,
      'files.writeIfUnchanged',
      worktreeId,
      {
        relativePath: a.path,
        content: a.content,
        diskPrecondition: {
          expectedSignature: a.version,
          requireLosslessUtf8: true,
          ...(a.recreate ? { allowMissing: true } : {}),
        },
      },
      WriteShape,
    )
    return r.ok
      ? { state: 'saved', version: orca.getWrittenContentDiskSignature(a.content) }
      : { state: 'conflict', reason: r.diskConflict }
  },
  /** Missing folders are created too. */
  create: (conn: OrcaConnection, worktreeId: string, path: string): Promise<ChangeFileResult> =>
    unlessExists(change(conn, 'files.createFile', worktreeId, { relativePath: path }, OkShape)),
  rename: (conn: OrcaConnection, worktreeId: string, a: { from: string; to: string }): Promise<ChangeFileResult> =>
    unlessExists(change(conn, 'files.rename', worktreeId, { oldRelativePath: a.from, newRelativePath: a.to }, OkShape)),
  /** Does not go through the trash. Does not delete a folder unless folder is set. */
  remove: async (conn: OrcaConnection, worktreeId: string, a: { path: string; folder: boolean }): Promise<void> => {
    await change(conn, 'files.delete', worktreeId, { relativePath: a.path, recursive: a.folder }, OkShape)
  },
  find: async (conn: OrcaConnection, worktreeId: string, query: string, signal?: AbortSignal): Promise<FoundFiles> => {
    const params = { worktree: `id:${worktreeId}`, query, limit: FIND_LIMIT, mode: 'quick-open' }
    const r = await callOrca(conn, 'files.searchPaths', params, FoundShape, { timeoutMs: 30_000, signal })
    return {
      files: r.files.map((x) => ({ path: slashes(x.relativePath), binary: x.kind === 'binary' })),
      truncated: r.truncated,
    }
  },
  search: async (
    conn: OrcaConnection,
    worktreeId: string,
    a: Omit<SearchTextRequest, 'worktree'>,
    signal?: AbortSignal,
  ): Promise<FoundText> => {
    const r = await callOrca(
      conn,
      'files.search',
      {
        worktree: `id:${worktreeId}`,
        query: a.query,
        caseSensitive: a.caseSensitive,
        wholeWord: a.wholeWord,
        useRegex: a.regex,
        maxResults: MATCH_LIMIT,
      },
      SearchShape,
      { timeoutMs: 60_000, signal },
    ).catch((e: unknown) => {
      if (a.regex && e instanceof OrcaRpcError && BAD_PATTERN.test(e.message)) return undefined
      throw e
    })
    if (!r) return { files: [], total: 0, truncated: false, badPattern: true }
    return {
      files: r.files.map((x) => ({
        path: slashes(x.relativePath),
        matches: x.matches.map((m) => ({ line: m.line, ...orca.searchMatchLineParts(m) })),
      })),
      total: r.totalMatches,
      truncated: r.truncated,
    }
  },
}
export type OrcaFiles = typeof orcaFiles
