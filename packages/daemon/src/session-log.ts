import {
  appendFileSync,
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
type Append = (path: string, data: Buffer) => void

const ROTATE_BYTES = 4 * 1024 * 1024
const HEADER = 5
const OUTPUT = 1
const RESIZE = 2

/**
 * 세션 하나의 기록. 화면을 담은 체크포인트와 그 뒤의 로그로 되살린다.
 * 로그 기록은 [u32 BE 길이][u8 종류][내용]이고, 세대(log-0, log-1 …)마다 파일이 다르다.
 */
export class SessionLog {
  /** 체크포인트가 깨져서 남은 로그로만 되살린다. 앞부분이 빠졌을 수 있다. */
  readonly damaged: boolean
  private generation: number
  private size: number
  private rotating = false

  private constructor(
    private readonly dir: string,
    private readonly append: Append,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.damaged = this.setAsideBrokenCheckpoint()
    // 쓰는 도중 죽어서 잘린 마지막 기록은 버린다.
    for (const n of this.generations()) {
      const bytes = readFileSync(this.path(n))
      const { end } = parse(bytes)
      if (end < bytes.length) truncateSync(this.path(n), end)
    }
    this.generation = this.generations().at(-1) ?? this.checkpoint()?.generation ?? 0
    this.size = readIfExists(this.path(this.generation))?.length ?? 0
  }

  static open(dir: string, append: Append = (path, data) => appendFileSync(path, data, { mode: 0o600 })): SessionLog {
    return new SessionLog(dir, append)
  }

  get shouldRotate(): boolean {
    return !this.rotating && this.size > ROTATE_BYTES
  }

  appendOutput(data: Buffer): void {
    this.write(OUTPUT, data)
  }

  appendResize(cols: number, rows: number): void {
    const size = Buffer.alloc(4)
    size.writeUInt16BE(cols, 0)
    size.writeUInt16BE(rows, 2)
    this.write(RESIZE, size)
  }

  load(): { checkpoint?: Checkpoint; records: LogRecord[] } {
    const saved = this.checkpoint()
    const records = this.read(saved?.generation ?? 0)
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
      appendFileSync(this.path(generation), '', { mode: 0o600 })
      writeFileSync(`${path}.tmp`, JSON.stringify({ generation, ...checkpoint }), { mode: 0o600 })
      renameSync(`${path}.tmp`, path)
      for (const n of this.generations()) if (n < generation - 1) unlinkSync(this.path(n))
    }
  }

  private write(type: number, payload: Buffer): void {
    const header = Buffer.alloc(HEADER)
    header.writeUInt32BE(payload.length, 0)
    header.writeUInt8(type, 4)
    const path = this.path(this.generation)
    try {
      this.append(path, Buffer.concat([header, payload]))
    } catch (e) {
      // 일부만 쓰였으면 뒤의 기록까지 못 읽게 되므로 되돌린다.
      if (readIfExists(path)) truncateSync(path, this.size)
      throw e
    }
    this.size += HEADER + payload.length
  }

  private read(from: number): LogRecord[] {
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

function parse(bytes: Buffer): { records: LogRecord[]; end: number } {
  const records: LogRecord[] = []
  let at = 0
  while (at + HEADER <= bytes.length) {
    const next = at + HEADER + bytes.readUInt32BE(at)
    if (next > bytes.length) break
    const type = bytes.readUInt8(at + 4)
    const payload = bytes.subarray(at + HEADER, next)
    if (type === OUTPUT) records.push({ type: 'output', data: payload })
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
