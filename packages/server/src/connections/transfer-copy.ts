import { createReadStream } from 'node:fs'
import { chmod, open, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { joinPath, parentOf, WRITE_WINDOW, type RemoteFiles } from '@pitter/connections/files'
import { refuse } from './file-errors.js'
import { partName } from './remote-text.js'
import type { PlannedFile } from './transfer-plan.js'
import { localSide } from './transfer-sides.js'

const BLOCK = 256 * 1024

/** The state of the original. Checked for being unchanged when resuming after a pause. */
export type Source = { size: number; modifiedAt: number }
export type CopyJob = {
  files: RemoteFiles
  file: PlannedFile
  /** A mark for building the temporary file name. Fixed by the transfer and the order, so it is the same after a restart. */
  part: string
  /** State of the original that was partly moved earlier. Without it, moves from the start. */
  resume: Source | undefined
  signal: AbortSignal
  /** Moving started. Records the state of the original to compare when resuming. */
  started(source: Source): void
  progress(bytes: number): void
}

const changed = () => refuse('source_changed', 'The original changed while it was being moved')
const same = (a: Source, b: Source) => a.size === b.size && a.modifiedAt === b.modifiedAt
/** SFTP times are in seconds. */
const sameTime = (a: number, b: number) => Math.floor(a / 1000) === Math.floor(b / 1000)

export const remotePart = (to: string, part: string): string => joinPath(parentOf(to), partName(part))
const localPart = (to: string, part: string) => join(dirname(to), partName(part))

/** Where to resume. If the original changed, does not resume. */
function begin(job: CopyJob, source: Source): boolean {
  if (job.resume && !same(job.resume, source)) throw changed()
  job.started(source)
  return job.resume !== undefined
}

export async function upload(job: CopyJob): Promise<void> {
  const { files, file, signal } = job
  const temp = remotePart(file.to, job.part)
  const look = async (): Promise<Source> => {
    const s = await localSide.stat(file.from)
    if (s?.kind !== 'file') throw refuse('not_found', 'The original file does not exist on this computer')
    return { size: s.size, modifiedAt: s.modifiedAt }
  }
  const source = await look()
  const from = begin(job, source) ? Math.min(await settled(files, temp), source.size) : 0
  job.progress(from)
  const mode = file.mode === undefined ? undefined : file.mode & 0o777
  const reading = createReadStream(file.from, { start: from, highWaterMark: BLOCK, signal })
  // If the server refuses first, nobody listens for this stream's error.
  reading.on('error', () => {})
  try {
    await files.write(temp, reading, {
      from,
      signal,
      acked: (n) => job.progress(n),
      // Even a read-only file must be writable by us until the upload finishes.
      ...(mode === undefined ? {} : { mode: mode | 0o600 }),
    })
  } finally {
    reading.destroy()
  }
  if (mode !== undefined && (mode & 0o600) !== 0o600) await files.chmod(temp, mode).catch(() => {})
  const made = await files.stat(temp)
  if (made?.size !== source.size || !same(await look(), source)) throw changed()
  // Some servers cannot change the time. The content is all uploaded.
  await files.setModified(temp, source.modifiedAt).catch(() => {})
  signal.throwIfAborted()
  const there = await files.stat(file.to)
  if (!there) return files.rename(temp, file.to)
  if (file.replaces) {
    await files.chmod(temp, there.mode).catch(() => {})
    return files.replace(temp, file.to)
  }
  await finished(there, source, () => files.unlink(temp))
}

export async function download(job: CopyJob): Promise<void> {
  const { files, file, signal } = job
  const temp = localPart(file.to, job.part)
  const look = async (): Promise<Source> => {
    const s = await files.stat(file.from)
    if (s?.kind !== 'file') throw refuse('not_found', 'The original file does not exist on the server')
    return { size: s.size, modifiedAt: s.modifiedAt }
  }
  const source = await look()
  const kept = begin(job, source) ? ((await localSide.stat(temp))?.size ?? 0) : 0
  const from = kept <= source.size ? kept : 0
  job.progress(from)
  const out = await open(temp, from === 0 ? 'w' : 'a', 0o600)
  try {
    let at = from
    await files.read(
      file.from,
      { from, size: source.size },
      async (chunk) => {
        await out.appendFile(chunk)
        at += chunk.length
        job.progress(at)
      },
      signal,
    )
  } finally {
    await out.close()
  }
  if (!same(await look(), source)) throw changed()
  signal.throwIfAborted()
  const there = await stat(file.to).catch(() => undefined)
  if (there && !file.replaces)
    return finished({ size: there.size, modifiedAt: there.mtimeMs }, source, () => rm(temp, { force: true }))
  const mode = there ? there.mode : ((file.mode ?? 0o644) & 0o777 & ~process.umask()) | 0o600
  if (process.platform !== 'win32') await chmod(temp, mode & 0o7777)
  await utimes(temp, source.modifiedAt / 1000, source.modifiedAt / 1000)
  await rename(temp, file.to)
}

/** A file appeared in that place. If we moved it there and quit before recording it, treat it as done. */
async function finished(there: Source, source: Source, drop: () => Promise<void>): Promise<void> {
  if (there.size !== source.size || !sameTime(there.modifiedAt, source.modifiedAt))
    throw refuse('exists', 'The same name appeared while moving')
  await drop()
}

/** Where to resume from the temporary file left on the server. Right after a disconnect its size grows as the server finishes writing what it received. */
async function settled(files: RemoteFiles, temp: string): Promise<number> {
  let size = -1
  for (let i = 0; i < 20; i++) {
    const now = (await files.stat(temp))?.size ?? 0
    if (now === size) break
    size = now
    await sleep(200)
  }
  return Math.max(0, size - WRITE_WINDOW)
}

export async function dropLocalPart(to: string, part: string): Promise<void> {
  await rm(localPart(to, part), { force: true })
}
