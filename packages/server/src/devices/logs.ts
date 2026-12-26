import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { OrcaLogEntry } from '@pitter/orca-client'
import type { LogChunk, LogLevel, LogLine, LogRequest } from '@pitter/protocol'
import { parseDeviceId } from './device-errors.js'

/** Lines kept per source. Logs may contain secrets, so they are never written to a file. */
const KEEP = 1000
/** Maximum length of a line. */
const MAX_TEXT = 4000
/** Stops reading simulator logs when no screen is watching. */
const IDLE_MS = 15_000
/** Lines read at a time on Android. */
const LOGCAT_LINES = 500

type Entry = Omit<LogLine, 'seq'>

/** A record with only recent lines. The id changes when the server restarts or reading starts again. */
export class LogBuffer {
  readonly id = randomUUID()
  private lines: LogLine[] = []
  private seq = 0

  push(e: Entry): void {
    const text = e.text.length > MAX_TEXT ? `${e.text.slice(0, MAX_TEXT)}…` : e.text
    this.lines.push({ ...e, text, seq: ++this.seq })
    // Trim only after overflowing a little, so it does not shift every time.
    if (this.lines.length > KEEP * 1.2) this.lines = this.lines.slice(-KEEP)
  }

  read(log?: string, after = 0): LogChunk {
    const lines = this.lines.slice(-KEEP)
    return { log: this.id, lines: log === this.id ? lines.filter((l) => l.seq > after) : lines }
  }
}

export class LogError extends Error {}

/** The receiver of lines. Returns a function that ends it. If it ends by itself, reports why. */
export type StreamIosLog = (
  udid: string,
  system: boolean,
  on: { line(text: string): void; end(why: string): void },
) => () => void

const streamIosLog: StreamIosLog = (udid, system, on) => {
  const args = ['simctl', 'spawn', udid, 'log', 'stream', '--style', 'ndjson', '--level', system ? 'default' : 'debug']
  // Choose only directly installed apps. System logs are far more numerous and push out the app's logs.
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
  child.on('close', (code) => end(err.trim() || `simctl ended (${code ?? 'signal'})`))
  return () => {
    over = true
    child.kill('SIGTERM')
  }
}

const IOS_LEVEL: Record<string, LogLevel> = { Debug: 'debug', Error: 'error', Fault: 'error' }

/** One line of `log stream --style ndjson`. undefined for a notice line that is not a log. */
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

/** From the time given by the device, uses only hour:minute:second.millisecond. */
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

/** New lines without the part that overlaps the tail read before. If nothing overlaps, all are new. */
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
  /** Whether this computer is a Mac. iOS simulator logs are read only on a Mac. */
  mac?: boolean
  iosStream?: StreamIosLog
  idleMs?: number
}

/** Recent lines seen in the log tab. Kept only in memory, and device logs are read only while watched. */
export class LogService {
  private readonly app = new LogBuffer()
  private readonly pages = new Map<string, LogBuffer>()
  private readonly ios = new Map<string, Ios>()
  private readonly androids = new Map<string, Android>()

  constructor(private readonly opts: LogServiceOptions) {}

  /** Pitter's own record. */
  own(text: string): void {
    this.app.push({ at: now(), level: 'info', text })
  }

  /** The console of my browser tabs. */
  page(pageId: string, m: { level: LogLevel; text: string; from?: string }): void {
    let b = this.pages.get(pageId)
    if (!b) this.pages.set(pageId, (b = new LogBuffer()))
    b.push({ at: now(), ...m })
  }

  /** Discards the consoles of closed tabs. */
  keepPages(ids: string[]): void {
    for (const id of this.pages.keys()) if (!ids.includes(id)) this.pages.delete(id)
  }

  async read({ source, log, after }: LogRequest): Promise<LogChunk> {
    if (source.kind === 'app') return this.app.read(log, after)
    // A tab that has not written to the console yet has an empty record.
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
      throw new LogError('iOS simulator logs can be read only on a Mac.')
    // Used as a command argument, so accept only the shape of a UDID.
    if (!/^[0-9A-F-]{36}$/i.test(udid)) throw new LogError('The simulator id is not valid.')
    const key = `${udid}/${system}`
    let r = this.ios.get(key)
    if (r?.ended !== undefined) {
      // A read that ended, as with a simulator that is off, reports why once and starts again on the next request.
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

  /** orca has no continued reading, so read the tail again and add only the new lines. */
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
