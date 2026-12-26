import { randomUUID } from 'node:crypto'
import { PassThrough, Readable } from 'node:stream'
import { once } from 'node:events'
import { joinPath, nameOf, parentOf, safeName, type RemoteFiles } from '@pitter/connections/files'
import { refuse } from './file-errors.js'
import { partName } from './remote-text.js'

/**
 * 받는 대로 서버에 올린다(폰의 파일). 메모리에 모으지 않는다.
 * 다 받으면 제 이름으로 바꾸고, 도중에 끊기면 덜 올라간 파일을 지운다.
 */
export async function receive(
  files: RemoteFiles,
  q: { path: string; overwrite: boolean; size: number | undefined; signal: AbortSignal },
  body: AsyncIterable<Uint8Array>,
): Promise<void> {
  if (!safeName(nameOf(q.path))) throw refuse('name', '파일 이름이 맞지 않다')
  const there = await files.stat(q.path)
  if (there && (!q.overwrite || there.kind !== 'file')) throw refuse('exists', '같은 이름이 이미 있다')
  // 링크면 가리키는 파일을 바꾼다.
  const to = there ? await files.realpath(q.path) : q.path
  const temp = joinPath(parentOf(to), partName(randomUUID()))
  let got = 0
  try {
    await files.write(temp, body, { signal: q.signal, acked: (n) => (got = n) })
    if (q.size !== undefined && got !== q.size) throw refuse('lost', '파일을 다 받지 못했다')
    if (there) {
      await files.chmod(temp, there.mode).catch(() => {})
      await files.replace(temp, to)
    } else await files.rename(temp, to)
  } catch (e) {
    await files.unlink(temp).catch(() => {})
    throw e
  }
}

/** 서버의 파일을 읽는 대로 흘려보낸다. 받는 쪽이 그만두면 읽기도 멈춘다. */
export async function sendFile(files: RemoteFiles, path: string): Promise<{ size: number; body: ReadableStream }> {
  const stat = await files.stat(path)
  if (!stat) throw refuse('not_found', '서버에 그 파일이 없다')
  if (stat.kind !== 'file') throw refuse('failed', '파일이 아니다')
  const out = new PassThrough({ highWaterMark: 256 * 1024 })
  const stop = new AbortController()
  out.on('close', () => stop.abort())
  const reading = files.read(
    path,
    { from: 0, size: stat.size },
    async (chunk) => {
      if (!out.write(chunk)) await once(out, 'drain', { signal: stop.signal })
    },
    stop.signal,
  )
  reading.then(
    () => out.end(),
    (e: Error) => out.destroy(e),
  )
  out.on('error', () => {})
  return { size: stat.size, body: Readable.toWeb(out) as ReadableStream }
}
