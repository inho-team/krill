import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

export type Checkpoint = { serialized: string; cols: number; rows: number }
export type LogRecord = { type: 'output'; data: Buffer } | { type: 'resize'; cols: number; rows: number }
export type WriteFile = (path: string, data: Buffer | string, flag: 'a' | 'w') => void

const ROTATE_BYTES = 4 * 1024 * 1024
const HEADER = 5
const OUTPUT = 1
const RESIZE = 2
/** A write failed here and output is missing. */
const HOLE = 3
/** The tail not yet applied to the screen when switching generations. It is also in the previous generation, so it does not count as raw output. */
const CARRY = 4

export const writeFile: WriteFile = (path, data, flag) => writeFileSync(path, data, { flag, mode: 0o600 })

/**
 * Records of one session. Restored from a checkpoint holding the screen and the log after it.
 * A log record is [u32 BE length][u8 kind][content], and each generation (log-0, log-1 …) has its own file.
 */
export class SessionLog {
  /** The checkpoint is corrupt or a write has failed. The restored screen is missing output. */
  readonly damaged: boolean
  private hole = false
  private generation: number
  private size: number
  private rotating = false

  private constructor(
    private readonly dir: string,
    private readonly write: WriteFile,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    let damaged = this.setAsideBrokenCheckpoint()
    // Discards the last record if it was cut off by a crash during the write.
    for (const n of this.generations()) {
      const bytes = readFileSync(this.path(n))
      const { records, end } = parse(bytes)
      if (records.some((r) => r.type === 'hole')) damaged = true
      if (end < bytes.length) truncateSync(this.path(n), end)
    }
    this.damaged = damaged
    this.generation = this.generations().at(-1) ?? this.checkpoint()?.generation ?? 0
    this.size = readIfExists(this.path(this.generation))?.length ?? 0
  }

  static open(dir: string, write: WriteFile = writeFile): SessionLog {
    return new SessionLog(dir, write)
  }

  get isNew(): boolean {
    return this.generation === 0 && this.size === 0
  }

  get shouldRotate(): boolean {
    return !this.rotating && this.size > ROTATE_BYTES
  }

  appendOutput(data: Buffer): void {
    this.append(OUTPUT, data)
  }

  appendResize(cols: number, rows: number): void {
    const size = Buffer.alloc(4)
    size.writeUInt16BE(cols, 0)
    size.writeUInt16BE(rows, 2)
    this.append(RESIZE, size)
  }

  /** Right after beginRotate, passes on the tail that will not be in the snapshot. */
  appendCarry(held: Buffer): void {
    if (held.length) this.append(CARRY, held)
  }

  load(): { checkpoint?: Checkpoint; records: LogRecord[] } {
    const saved = this.checkpoint()
    const all = this.read(saved?.generation ?? 0)
    // The carried tail is used only when it directly follows the checkpoint. If the previous generation was read too, it is already included.
    const records = all.flatMap((r, i): LogRecord[] =>
      r.type === 'carry' ? (saved && i === 0 ? [{ type: 'output', data: r.data }] : []) : r.type === 'hole' ? [] : [r],
    )
    if (!saved) return { records }
    const { serialized, cols, rows } = saved
    return { checkpoint: { serialized, cols, rows }, records }
  }

  /** The end of the raw output. Reads back to the previous generation, which is kept for comparison. */
  tail(bytes: number): Buffer {
    const output = this.read(0).flatMap((r) => (r.type === 'output' ? [r.data] : []))
    return Buffer.concat(output).subarray(-bytes)
  }

  /**
   * Starts writing to a new generation. Give the returned function the screen as of this exact moment to commit it.
   * If we die before the commit, it is restored from the old checkpoint and the logs of both generations.
   */
  beginRotate(): (checkpoint: Checkpoint) => void {
    const generation = ++this.generation
    this.size = 0
    this.rotating = true
    return (checkpoint) => {
      this.rotating = false
      const path = join(this.dir, 'checkpoint.json')
      // Even if the new log is empty, the file must exist so the next open knows the generation.
      this.write(this.path(generation), '', 'a')
      this.write(`${path}.tmp`, JSON.stringify({ generation, ...checkpoint }), 'w')
      renameSync(`${path}.tmp`, path)
      for (const n of this.generations()) if (n < generation - 1) unlinkSync(this.path(n))
    }
  }

  private append(type: number, payload: Buffer): void {
    const path = this.path(this.generation)
    const bytes = Buffer.concat([...(this.hole ? [frame(HOLE, Buffer.alloc(0))] : []), frame(type, payload)])
    try {
      this.write(path, bytes, 'a')
    } catch (e) {
      this.hole = true
      // A partial write would make later records unreadable too, so roll it back.
      if (existsSync(path)) truncateSync(path, this.size)
      throw e
    }
    this.hole = false
    this.size += bytes.length
  }

  private read(from: number): StoredRecord[] {
    return this.generations()
      .filter((n) => n >= from)
      .flatMap((n) => parse(readFileSync(this.path(n))).records)
  }

  private setAsideBrokenCheckpoint(): boolean {
    try {
      const saved = this.checkpoint()
      if (!saved || Number.isInteger(saved.generation)) return false
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
    }
    const path = join(this.dir, 'checkpoint.json')
    renameSync(path, `${path}.broken`)
    return true
  }

  private checkpoint(): (Checkpoint & { generation: number }) | undefined {
    const raw = readIfExists(join(this.dir, 'checkpoint.json'))
    return raw && JSON.parse(raw.toString('utf8'))
  }

  private generations(): number[] {
    return readdirSync(this.dir)
      .flatMap((name) => /^log-(\d+)$/.exec(name)?.[1] ?? [])
      .map(Number)
      .sort((a, b) => a - b)
  }

  private path(generation: number): string {
    return join(this.dir, `log-${generation}`)
  }
}

type StoredRecord = LogRecord | { type: 'hole' } | { type: 'carry'; data: Buffer }

function frame(type: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(HEADER)
  header.writeUInt32BE(payload.length, 0)
  header.writeUInt8(type, 4)
  return Buffer.concat([header, payload])
}

function parse(bytes: Buffer): { records: StoredRecord[]; end: number } {
  const records: StoredRecord[] = []
  let at = 0
  while (at + HEADER <= bytes.length) {
    const next = at + HEADER + bytes.readUInt32BE(at)
    if (next > bytes.length) break
    const type = bytes.readUInt8(at + 4)
    const payload = bytes.subarray(at + HEADER, next)
    if (type === OUTPUT) records.push({ type: 'output', data: payload })
    else if (type === CARRY) records.push({ type: 'carry', data: payload })
    else if (type === HOLE) records.push({ type: 'hole' })
    else if (type === RESIZE && payload.length === 4)
      records.push({ type: 'resize', cols: payload.readUInt16BE(0), rows: payload.readUInt16BE(2) })
    else break
    at = next
  }
  return { records, end: at }
}

export function readIfExists(path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
