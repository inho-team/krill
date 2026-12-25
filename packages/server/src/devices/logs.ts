import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { OrcaLogEntry } from '@pitter/orca-client'
import type { LogChunk, LogLevel, LogLine, LogRequest } from '@pitter/protocol'
import { parseDeviceId } from './device-errors.js'

/** 출처마다 남겨 두는 줄 수. 로그에는 비밀이 섞일 수 있어 파일로는 쓰지 않는다. */
const KEEP = 1000
/** 한 줄의 최대 길이. */
const MAX_TEXT = 4000
/** 보는 화면이 없으면 시뮬레이터 로그 읽기를 끝낸다. */
const IDLE_MS = 15_000
/** Android에서 한 번에 읽는 줄 수. */
const LOGCAT_LINES = 500

type Entry = Omit<LogLine, 'seq'>

/** 최근 줄만 갖는 기록. id는 서버를 다시 켜거나 다시 읽기 시작하면 바뀐다. */
export class LogBuffer {
  readonly id = randomUUID()
  private lines: LogLine[] = []
  private seq = 0

  push(e: Entry): void {
    const text = e.text.length > MAX_TEXT ? `${e.text.slice(0, MAX_TEXT)}…` : e.text
    this.lines.push({ ...e, text, seq: ++this.seq })
    // 매번 옮기지 않도록 조금 넘친 뒤에 자른다.
    if (this.lines.length > KEEP * 1.2) this.lines = this.lines.slice(-KEEP)
  }

  read(log?: string, after = 0): LogChunk {
    const lines = this.lines.slice(-KEEP)
    return { log: this.id, lines: log === this.id ? lines.filter((l) => l.seq > after) : lines }
  }
}

export class LogError extends Error {}

/** 줄을 받는 쪽. 끝내는 함수를 돌려준다. 스스로 끝나면 까닭을 알린다. */
export type StreamIosLog = (
  udid: string,
  system: boolean,
  on: { line(text: string): void; end(why: string): void },
) => () => void

const streamIosLog: StreamIosLog = (udid, system, on) => {
  const args = ['simctl', 'spawn', udid, 'log', 'stream', '--style', 'ndjson', '--level', system ? 'default' : 'debug']
  // 직접 설치한 앱만 고른다. 시스템 로그는 훨씬 많아 앱의 로그를 밀어낸다.
  if (!system) args.push('--predicate', 'processImagePath CONTAINS "/Containers/Bundle/Application/"')
  const child = spawn('xcrun', args, { stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  let over = false
  const end = (why: string) => {
    if (!over) on.end(why)
    over = true
  }
  child.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-500)))
  createInterface({ input: child.stdout }).on('line', (l) => over || on.line(l))
  child.on('error', (e) => end(e.message))
  child.on('close', (code) => end(err.trim() || `simctl이 끝났다(${code ?? '신호'})`))
  return () => {
    over = true
    child.kill('SIGTERM')
  }
}

const IOS_LEVEL: Record<string, LogLevel> = { Debug: 'debug', Error: 'error', Fault: 'error' }

/** `log stream --style ndjson`의 한 줄. 로그가 아닌 안내 줄이면 undefined. */
export function parseIosLine(line: string): Entry | undefined {
  if (!line.startsWith('{')) return undefined
  let o: Record<string, unknown>
  try {
    o = JSON.parse(line) as Record<string, unknown>
  } catch {
    return undefined
  }
  if (typeof o.eventMessage !== 'string' || !o.eventMessage) return undefined
  const path = typeof o.processImagePath === 'string' ? o.processImagePath : ''
  return {
    at: timeOf(String(o.timestamp ?? '')),
    level: IOS_LEVEL[String(o.messageType)] ?? 'info',
    from: path.split('/').at(-1) || 'iOS',
    text: o.eventMessage,
  }
}

/** 기기가 준 시각에서 시:분:초.밀리초만 쓴다. */
const timeOf = (s: string) => /\d{2}:\d{2}:\d{2}\.\d{3}/.exec(s)?.[0] ?? ''
const now = () => {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

const ANDROID_LEVEL: Record<string, LogLevel> = {
  V: 'debug',
  D: 'debug',
  W: 'warn',
  E: 'error',
  F: 'error',
  A: 'error',
}
const androidEntry = (e: OrcaLogEntry): Entry => ({
  at: timeOf(e.timestamp ?? ''),
  level: ANDROID_LEVEL[e.level ?? ''] ?? 'info',
  ...(e.tag ? { from: e.tag } : {}),
  text: e.message,
})

/** 앞서 읽은 꼬리와 겹치는 만큼을 뺀 새 줄. 겹치지 않으면 전부 새 줄이다. */
export function newTail(prev: string[], next: string[]): number {
  for (let k = Math.min(prev.length, next.length); k > 0; k--) {
    const from = prev.length - k
    let i = 0
    while (i < k && prev[from + i] === next[i]) i++
    if (i === k) return k
  }
  return 0
}

type Ios = { buffer: LogBuffer; stop(): void; idle: ReturnType<typeof setTimeout> | undefined; ended?: string }
type Android = { buffer: LogBuffer; seen: string[]; busy?: Promise<void> | undefined }

export type LogServiceOptions = {
  logcat(deviceId: string, lines: number): Promise<OrcaLogEntry[]>
  /** 이 컴퓨터가 맥인가. iOS 시뮬레이터 로그는 맥에서만 읽는다. */
  mac?: boolean
  iosStream?: StreamIosLog
  idleMs?: number
}

/** 로그 탭이 보는 최근 줄. 메모리에만 두고, 기기 로그는 보는 동안만 읽는다. */
export class LogService {
  private readonly app = new LogBuffer()
  private readonly pages = new Map<string, LogBuffer>()
  private readonly ios = new Map<string, Ios>()
  private readonly androids = new Map<string, Android>()

  constructor(private readonly opts: LogServiceOptions) {}

  /** Pitter 자신의 기록. */
  own(text: string): void {
    this.app.push({ at: now(), level: 'info', text })
  }

  /** 내 브라우저 탭의 콘솔. */
  page(pageId: string, m: { level: LogLevel; text: string; from?: string }): void {
    let b = this.pages.get(pageId)
    if (!b) this.pages.set(pageId, (b = new LogBuffer()))
    b.push({ at: now(), ...m })
  }

  /** 닫힌 탭의 콘솔을 버린다. */
  keepPages(ids: string[]): void {
    for (const id of this.pages.keys()) if (!ids.includes(id)) this.pages.delete(id)
  }

  async read({ source, log, after }: LogRequest): Promise<LogChunk> {
    if (source.kind === 'app') return this.app.read(log, after)
    // 아직 콘솔에 아무것도 남기지 않은 탭이면 빈 기록이다.
    if (source.kind === 'page') return this.pages.get(source.pageId)?.read(log, after) ?? { log: '', lines: [] }
    const { platform, orcaId } = parseDeviceId(source.deviceId)
    const buffer = platform === 'ios' ? this.readIos(orcaId, source.system === true) : await this.readAndroid(orcaId)
    return buffer.read(log, after)
  }

  close(): void {
    for (const r of this.ios.values()) {
      clearTimeout(r.idle)
      r.stop()
    }
    this.ios.clear()
  }

  private readIos(udid: string, system: boolean): LogBuffer {
    if (!(this.opts.mac ?? process.platform === 'darwin'))
      throw new LogError('iOS 시뮬레이터 로그는 맥에서만 읽을 수 있다.')
    // 명령의 인자로 쓰므로 UDID 모양만 받는다.
    if (!/^[0-9A-F-]{36}$/i.test(udid)) throw new LogError('시뮬레이터 id가 맞지 않다.')
    const key = `${udid}/${system}`
    let r = this.ios.get(key)
    if (r?.ended !== undefined) {
      // 꺼진 시뮬레이터처럼 끝난 읽기는 까닭을 한 번 알리고, 다음 물음에 다시 시작한다.
      clearTimeout(r.idle)
      this.ios.delete(key)
      throw new LogError(r.ended)
    }
    if (!r) {
      const started: Ios = { buffer: new LogBuffer(), stop: () => {}, idle: undefined }
      started.stop = (this.opts.iosStream ?? streamIosLog)(udid, system, {
        line: (text) => {
          const e = parseIosLine(text)
          if (e) started.buffer.push(e)
        },
        end: (why) => (started.ended = why),
      })
      this.ios.set(key, (r = started))
    }
    const cur = r
    clearTimeout(cur.idle)
    cur.idle = setTimeout(() => {
      cur.stop()
      if (this.ios.get(key) === cur) this.ios.delete(key)
    }, this.opts.idleMs ?? IDLE_MS)
    cur.idle.unref?.()
    return cur.buffer
  }

  /** orca는 이어 읽기를 주지 않아 꼬리를 다시 읽고 새 줄만 더한다. */
  private async readAndroid(id: string): Promise<LogBuffer> {
    let r = this.androids.get(id)
    if (!r) this.androids.set(id, (r = { buffer: new LogBuffer(), seen: [] }))
    const cur = r
    cur.busy ??= this.opts
      .logcat(id, LOGCAT_LINES)
      .then((entries) => {
        const keys = entries.map((e) => JSON.stringify(e))
        for (const e of entries.slice(newTail(cur.seen, keys))) cur.buffer.push(androidEntry(e))
        cur.seen = keys
      })
      .finally(() => (cur.busy = undefined))
    await cur.busy
    return cur.buffer
  }
}
