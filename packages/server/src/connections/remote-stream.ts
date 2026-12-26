import { randomUUID } from 'node:crypto'
import { PassThrough, Readable } from 'node:stream'
import { once } from 'node:events'
import { joinPath, nameOf, parentOf, safeName, type RemoteFiles } from '@pitter/connections/files'
import { refuse } from './file-errors.js'
import { partName } from './remote-text.js'

/**
 * Uploads to the server as it arrives (files from a phone). Not gathered in memory.
 * Renames to the real name once complete; if cut off, deletes the partial file.
 */
export async function receive(
  files: RemoteFiles,
  q: { path: string; overwrite: boolean; size: number | undefined; signal: AbortSignal },
  body: AsyncIterable<Uint8Array>,
): Promise<void> {
  if (!safeName(nameOf(q.path))) throw refuse('name', 'The file name is not valid')
  const there = await files.stat(q.path)
  if (there && (!q.overwrite || there.kind !== 'file')) throw refuse('exists', 'The same name already exists')
  // For a link, replace the file it points to.
  const to = there ? await files.realpath(q.path) : q.path
  const temp = joinPath(parentOf(to), partName(randomUUID()))
  let got = 0
  try {
    await files.write(temp, body, { signal: q.signal, acked: (n) => (got = n) })
    if (q.size !== undefined && got !== q.size) throw refuse('lost', 'The file did not arrive completely')
    if (there) {
      await files.chmod(temp, there.mode).catch(() => {})
      await files.replace(temp, to)
    } else await files.rename(temp, to)
  } catch (e) {
    await files.unlink(temp).catch(() => {})
    throw e
  }
}

/** Streams a server file as it is read. If the receiver gives up, reading stops too. */
export async function sendFile(files: RemoteFiles, path: string): Promise<{ size: number; body: ReadableStream }> {
  const stat = await files.stat(path)
  if (!stat) throw refuse('not_found', 'That file does not exist on the server')
  if (stat.kind !== 'file') throw refuse('failed', 'It is not a file')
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
