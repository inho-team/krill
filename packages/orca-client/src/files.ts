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
    message: 'contentBase64의 길이와 다르다',
  })
/** 미리보기로 읽은 구간. version은 파일이 바뀌면 달라진다. */
export type DocChunk = { bytes: Uint8Array; size: number; version: string }
/** denied: 문서의 폴더 밖이라 따로 허락해야 한다. update: 그 기기의 orca가 미리보기 읽기를 모른다. */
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

/** orca가 한 번에 주는 바이트의 상한. */
export const FILE_CHUNK_BYTES = 512 * 1024
/** orca는 없는 파일과 폴더를 코드 없이 문구로만 알린다. */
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
/** orca가 한 번에 주는 이름 찾기 결과의 상한. */
const FIND_LIMIT = 32
/** 기기의 rg가 정규식을 읽지 못했을 때의 문구. */
const BAD_PATTERN = /regex parse error|regex could not be compiled/
/** 한 화면에서 훑을 만큼만 받는다. 넘으면 truncated다. */
const MATCH_LIMIT = 500
/** Windows의 orca는 찾기 결과를 \\로 준다. 다른 응답처럼 /로 맞춘다. */
const slashes = (path: string) => path.replaceAll('\\', '/')

/** orca는 이미 있는 이름을 코드 없이 문구로만 알린다. */
const unlessExists = (done: Promise<unknown>): Promise<ChangeFileResult> =>
  done.then(
    () => ({ state: 'done' }),
    (e: unknown) => {
      if (e instanceof OrcaRpcError && e.message.endsWith('already exists in this location')) return { state: 'exists' }
      throw e
    },
  )

/** 이 기능이 있는 orca만 그 사이 바뀐 파일과 UTF-8이 아닌 파일을 스스로 거절한다. 없으면 저장하지 않는다. */
export const SAFE_WRITE_CAPABILITY = 'files.write.identical-noop.v1'

/**
 * 파일을 바꾸는 요청. 닿았는지 모르면 SendOutcomeUnknown이다.
 * orca는 원격에서 온 요청에 워크트리가 있는 곳을 밝히게 한다. 읽기처럼 그 기기에 있는 워크트리만 다룬다.
 */
const change = <T>(conn: OrcaConnection, method: string, worktreeId: string, params: object, shape: z.ZodType<T>) =>
  callOrca(conn, method, { worktree: `id:${worktreeId}`, expectedExecutionHostId: 'local', ...params }, shape, {
    timeoutMs: 30_000,
  }).catch((e: unknown) => {
    throw e instanceof OrcaRpcError || e instanceof UnexpectedOrcaResponse ? e : transportError(method, e)
  })

/** 워크트리 파일. 저장은 읽은 뒤 바뀌지 않았을 때만 하는 files.writeIfUnchanged로만 한다. */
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
      // orca는 바이너리 파일을 읽지 않고 binary_file로 거절한다.
      if (e instanceof OrcaRpcError && e.message.includes('binary_file'))
        return { path, content: '', truncated: false, size: 0, binary: true }
      throw e
    }
    const file = { path: r.relativePath, content: r.content, truncated: r.truncated, size: r.byteLength }
    if (r.truncated) return file
    // 읽지 못한 바이트는 U+FFFD로 온다. 원래 글을 알 수 없으므로 고치지 않는다.
    if (r.content.includes('\uFFFD')) return { ...file, locked: 'encoding' }
    return { ...file, version: orca.getDiskBaselineSignature(r.content) }
  },
  // 실행 명령과 대상 패턴은 Orca가 해당 프로젝트에서 직접 읽는다.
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
      throw new Error('포맷터가 빈 글을 반환했습니다.')
    return result
  },
  /**
   * 파일의 한 구간을 바이트 그대로 읽는다. 이미지·PDF·영상과 큰 글의 뒷부분에 쓴다.
   * length는 FILE_CHUNK_BYTES까지다. 파일이 없거나 폴더면 undefined다.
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
   * 미리보는 문서와 그것이 쓰는 파일의 한 구간. entry의 폴더(워크트리의 맨 위면 entry만)와 roots 안의 파일만 준다.
   * 심볼릭 링크로 밖을 가리키는 것까지 그 기기가 직접 확인해 거절한다.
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
  /** version을 읽은 뒤 바뀌지 않았을 때만 쓴다. 같은 글을 다시 보내도 결과가 같다. */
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
  /** 없는 폴더는 함께 만든다. */
  create: (conn: OrcaConnection, worktreeId: string, path: string): Promise<ChangeFileResult> =>
    unlessExists(change(conn, 'files.createFile', worktreeId, { relativePath: path }, OkShape)),
  rename: (conn: OrcaConnection, worktreeId: string, a: { from: string; to: string }): Promise<ChangeFileResult> =>
    unlessExists(change(conn, 'files.rename', worktreeId, { oldRelativePath: a.from, newRelativePath: a.to }, OkShape)),
  /** 휴지통을 거치지 않는다. folder가 아니면 폴더를 지우지 않는다. */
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
