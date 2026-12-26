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

/** 원본의 모습. 멈췄다가 이을 때 그대로인지 본다. */
export type Source = { size: number; modifiedAt: number }
export type CopyJob = {
  files: RemoteFiles
  file: PlannedFile
  /** 임시 파일의 이름을 만들 표시. 전송과 순서로 정해져 다시 켜도 같다. */
  part: string
  /** 앞서 옮기다 만 원본의 모습. 없으면 처음부터 옮긴다. */
  resume: Source | undefined
  signal: AbortSignal
  /** 옮기기 시작했다. 이을 때 견줄 원본의 모습을 적어 둔다. */
  started(source: Source): void
  progress(bytes: number): void
}

const changed = () => refuse('source_changed', '옮기는 동안 원본이 바뀌었다')
const same = (a: Source, b: Source) => a.size === b.size && a.modifiedAt === b.modifiedAt
/** SFTP의 시각은 초 단위다. */
const sameTime = (a: number, b: number) => Math.floor(a / 1000) === Math.floor(b / 1000)

export const remotePart = (to: string, part: string): string => joinPath(parentOf(to), partName(part))
const localPart = (to: string, part: string) => join(dirname(to), partName(part))

/** 이을 자리. 원본이 바뀌었으면 잇지 않는다. */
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
    if (s?.kind !== 'file') throw refuse('not_found', '이 컴퓨터에 원본 파일이 없다')
    return { size: s.size, modifiedAt: s.modifiedAt }
  }
  const source = await look()
  const from = begin(job, source) ? Math.min(await settled(files, temp), source.size) : 0
  job.progress(from)
  const mode = file.mode === undefined ? undefined : file.mode & 0o777
  const reading = createReadStream(file.from, { start: from, highWaterMark: BLOCK, signal })
  // 서버가 먼저 거절하면 아무도 이 스트림의 오류를 듣지 않는다.
  reading.on('error', () => {})
  try {
    await files.write(temp, reading, {
      from,
      signal,
      acked: (n) => job.progress(n),
      // 읽기만 되는 파일도 다 올릴 때까지는 우리가 쓸 수 있어야 한다.
      ...(mode === undefined ? {} : { mode: mode | 0o600 }),
    })
  } finally {
    reading.destroy()
  }
  if (mode !== undefined && (mode & 0o600) !== 0o600) await files.chmod(temp, mode).catch(() => {})
  const made = await files.stat(temp)
  if (made?.size !== source.size || !same(await look(), source)) throw changed()
  // 시각을 못 바꾸는 서버도 있다. 내용은 다 올라갔다.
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
    if (s?.kind !== 'file') throw refuse('not_found', '서버에 원본 파일이 없다')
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

/** 그 자리에 파일이 생겼다. 우리가 옮겨 놓고 적기 전에 꺼진 것이면 끝난 것으로 본다. */
async function finished(there: Source, source: Source, drop: () => Promise<void>): Promise<void> {
  if (there.size !== source.size || !sameTime(there.modifiedAt, source.modifiedAt))
    throw refuse('exists', '옮기는 동안 같은 이름이 생겼다')
  await drop()
}

/** 서버에 남은 임시 파일에서 이을 자리. 끊은 직후에는 서버가 받아 둔 것을 마저 쓰느라 크기가 는다. */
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
