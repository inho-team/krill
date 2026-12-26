import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const Any = z.unknown()
const UploadShape = z.object({ uploadId: z.string().min(1) }).passthrough()
/** Size of one upload chunk. A multiple of 3 so that it fits base64 groups of four characters. */
const CHUNK = 384 * 1024
/** Maximum size of one image orca accepts (24MiB of base64). */
export const TERMINAL_IMAGE_MAX_BYTES = 18 * 1024 * 1024
/** Folder where orca puts files dropped onto another device. */
const DROPS = '.orca/drops'

function* chunks(bytes: Buffer) {
  for (let at = 0; at === 0 || at < bytes.length; at += CHUNK) yield bytes.subarray(at, at + CHUNK).toString('base64')
}

/** Uploads an image pasted into the terminal to that device's temporary folder and gives its path. */
async function image(conn: OrcaConnection, name: string, bytes: Buffer): Promise<string> {
  const { uploadId } = await callOrca(
    conn,
    'clipboard.startImageUpload',
    { expectedBase64Length: Math.ceil(bytes.length / 3) * 4, fileName: name },
    UploadShape,
  )
  try {
    let offset = 0
    for (const contentBase64 of chunks(bytes)) {
      await callOrca(conn, 'clipboard.appendImageUploadChunk', { uploadId, offset, contentBase64 }, Any)
      offset += contentBase64.length
    }
    return await callOrca(conn, 'clipboard.commitImageUpload', { uploadId }, z.string().min(1))
  } catch (e) {
    await callOrca(conn, 'clipboard.abortImageUpload', { uploadId }, Any).catch(() => undefined)
    throw e
  }
}

/** Uploads to `.orca/drops` in the worktree and gives a relative path. Each file gets its own folder so that names do not clash. */
async function drop(conn: OrcaConnection, worktreeId: string, name: string, bytes: Buffer): Promise<string> {
  const at = (relativePath: string) => ({
    worktree: `id:${worktreeId}`,
    expectedExecutionHostId: 'local',
    relativePath,
  })
  const folder = `${DROPS}/${randomUUID()}`
  await callOrca(conn, 'files.createDir', at(folder), Any)
  // Keeps uploaded files out of git status. A file the user edited is not overwritten.
  try {
    await callOrca(conn, 'files.createFile', at(`${DROPS}/.gitignore`), Any)
    await callOrca(conn, 'files.write', { ...at(`${DROPS}/.gitignore`), content: '*\n' }, Any)
  } catch (e) {
    if (!(e instanceof OrcaRpcError)) throw e
  }
  const path = `${folder}/${name}`
  let append = false
  for (const contentBase64 of chunks(bytes)) {
    await callOrca(conn, 'files.writeBase64Chunk', { ...at(path), contentBase64, append }, Any, { timeoutMs: 30_000 })
    append = true
  }
  return path
}

/** Same value as orca's close confirmation. Checks whether a program is running under the shell. */
const RunningShape = z.object({
  process: z.object({
    foregroundProcess: z.string().nullish(),
    hasChildProcesses: z.boolean().optional(),
    childProcessEvidence: z.string().optional(),
    verdict: z.string().optional(),
  }),
})

async function running(
  conn: OrcaConnection,
  handle: string,
): Promise<{ state: 'running' | 'idle' | 'unknown'; program?: string }> {
  const params = { terminal: handle, scanChildProcesses: true }
  const { process: p } = await callOrca(conn, 'terminal.inspectProcess', params, RunningShape)
  const seen = p.childProcessEvidence ?? (p.hasChildProcesses ? 'children' : 'no-children')
  if (p.verdict === 'unverifiable' || seen === 'unverifiable') return { state: 'unknown' }
  if (seen !== 'children') return { state: 'idle' }
  return { state: 'running', ...(p.foregroundProcess ? { program: p.foregroundProcess } : {}) }
}

export const orcaTerminalFiles = {
  running,
  /** Sets the tab name. An empty string returns to the name orca chose. */
  rename: async (conn: OrcaConnection, handle: string, title: string): Promise<void> => {
    await callOrca(conn, 'terminal.rename', { terminal: handle, title: title.trim() || null }, Any)
  },
  image,
  drop,
}
export type OrcaTerminalFiles = typeof orcaTerminalFiles
