import type { FileContent, FileEntry, WriteFileResult } from '@pitter/protocol'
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
}
export type OrcaFiles = typeof orcaFiles
