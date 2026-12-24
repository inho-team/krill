import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const Any = z.unknown()
const UploadShape = z.object({ uploadId: z.string().min(1) }).passthrough()
/** 한 번에 올리는 크기. base64 네 글자 묶음에 맞게 3의 배수다. */
const CHUNK = 384 * 1024
/** orca가 받는 그림 하나의 상한(base64 24MiB). */
export const TERMINAL_IMAGE_MAX_BYTES = 18 * 1024 * 1024
/** orca가 다른 기기에 끌어 놓은 파일을 두는 폴더. */
const DROPS = '.orca/drops'

function* chunks(bytes: Buffer) {
  for (let at = 0; at === 0 || at < bytes.length; at += CHUNK) yield bytes.subarray(at, at + CHUNK).toString('base64')
}

/** 터미널에 붙인 그림을 그 기기의 임시 폴더에 올리고 경로를 준다. */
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

/** 워크트리의 `.orca/drops`에 올리고 상대 경로를 준다. 이름이 겹치지 않게 파일마다 폴더를 따로 둔다. */
async function drop(conn: OrcaConnection, worktreeId: string, name: string, bytes: Buffer): Promise<string> {
  const at = (relativePath: string) => ({
    worktree: `id:${worktreeId}`,
    expectedExecutionHostId: 'local',
    relativePath,
  })
  const folder = `${DROPS}/${randomUUID()}`
  await callOrca(conn, 'files.createDir', at(folder), Any)
  // git status에 올린 파일이 보이지 않게 한다. 사용자가 고친 파일은 덮어쓰지 않는다.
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

export const orcaTerminalFiles = {
  image,
  drop,
}
export type OrcaTerminalFiles = typeof orcaTerminalFiles
