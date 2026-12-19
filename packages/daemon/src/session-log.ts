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
/** 여기서 쓰기에 실패해 출력이 빠졌다. */
const HOLE = 3
/** 세대를 바꿀 때 화면에 아직 반영되지 않은 끝부분. 앞 세대에도 있으므로 원시 출력으로 세지 않는다. */
const CARRY = 4

export const writeFile: WriteFile = (path, data, flag) => writeFileSync(path, data, { flag, mode: 0o600 })

/**
 * 세션 하나의 기록. 화면을 담은 체크포인트와 그 뒤의 로그로 되살린다.
 * 로그 기록은 [u32 BE 길이][u8 종류][내용]이고, 세대(log-0, log-1 …)마다 파일이 다르다.
 */
export class SessionLog {
  /** 체크포인트가 깨졌거나 쓰기에 실패한 적이 있다. 되살린 화면에 빠진 출력이 있다. */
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
    // 쓰는 도중 죽어서 잘린 마지막 기록은 버린다.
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

  /** beginRotate 바로 뒤에, 스냅샷에 담기지 않을 끝부분을 넘긴다. */
  appendCarry(held: Buffer): void {
    if (held.length) this.append(CARRY, held)
  }

  load(): { checkpoint?: Checkpoint; records: LogRecord[] } {
    const saved = this.checkpoint()
    const all = this.read(saved?.generation ?? 0)
    // 넘겨받은 끝부분은 체크포인트에서 바로 이어질 때만 쓴다. 앞 세대도 읽었다면 이미 들어 있다.
    const records = all.flatMap((r, i): LogRecord[] =>
      r.type === 'carry' ? (saved && i === 0 ? [{ type: 'output', data: r.data }] : []) : r.type === 'hole' ? [] : [r],
    )
    if (!saved) return { records }
    const { serialized, cols, rows } = saved
    return { checkpoint: { serialized, cols, rows }, records }
  }

  /** 원시 출력의 끝부분. 대조용으로 남겨 둔 직전 세대까지 읽는다. */
  tail(bytes: number): Buffer {
    const output = this.read(0).flatMap((r) => (r.type === 'output' ? [r.data] : []))
    return Buffer.concat(output).subarray(-bytes)
  }

  /**
   * 새 세대에 쓰기 시작한다. 돌려준 함수에 바로 이 순간의 화면을 주면 확정된다.
   * 확정 전에 죽으면 옛 체크포인트와 두 세대의 로그로 되살린다.
   */
  beginRotate(): (checkpoint: Checkpoint) => void {
    const generation = ++this.generation
    this.size = 0
    this.rotating = true
    return (checkpoint) => {
      this.rotating = false
      const path = join(this.dir, 'checkpoint.json')
      // 새 로그가 비어 있어도 파일이 있어야 다음에 열 때 세대를 안다.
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
      // 일부만 쓰였으면 뒤의 기록까지 못 읽게 되므로 되돌린다.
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
