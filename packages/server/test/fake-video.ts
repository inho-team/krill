import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { type VideoSnapshot } from '@pitter/protocol'
import { VideoService, type EngineChild } from '../src/video/video.js'
import { tempStore } from './temp-store.js'

/** One run of the fake engine. The test decides its output and exit. */
export class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  signals: string[] = []
  constructor(
    readonly args: string[],
    readonly env: NodeJS.ProcessEnv,
  ) {
    super()
  }
  kill(signal?: NodeJS.Signals | number): boolean {
    this.signals.push(String(signal))
    return true
  }
  err(text: string) {
    this.stderr.write(text)
  }
  async exit(code: number | null, signal: NodeJS.Signals | null = null) {
    // Pauses a beat so that the output is read first.
    await new Promise((r) => setImmediate(r))
    this.exitCode = code
    this.signalCode = signal
    this.emit('exit', code, signal)
    this.emit('close', code, signal)
  }
}

export function setup(over: { store?: ReturnType<typeof tempStore>; tools?: string[]; engine?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-video-'))
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  for (const t of over.tools ?? ['ffmpeg', 'whisper-cli', 'uv']) writeFileSync(join(bin, t), '')
  const engine = join(bin, 'vengine')
  if (over.engine !== false) writeFileSync(engine, '')
  const episode = join(dir, 'ep', 'episode.json')
  mkdirSync(dirname(episode))
  writeFileSync(episode, '{}')
  const children: FakeChild[] = []
  const store = over.store ?? tempStore()
  const known = new Map<string, { hostId: string; sessionId: string }>()
  let n = 0
  let clock = 1000
  const video = new VideoService({
    store,
    engine,
    themesDir: join(dir, 'themes'),
    log: () => undefined,
    spawn: (_bin, args, env) => {
      const c = new FakeChild(args, env)
      children.push(c)
      return c as unknown as EngineChild
    },
    searchPath: [bin],
    now: () => clock++,
    newId: () => `v${++n}`,
    killMs: 20,
    session: (me) => known.get(me),
    quickMs: 200,
    linkMs: 1000,
  })
  const snaps: VideoSnapshot[] = []
  video.on('video', (s: VideoSnapshot) => snaps.push(structuredClone(s)))
  return { dir, episode, known, video, children, store, snaps, tick: (ms: number) => (clock += ms) }
}

/** Makes the files a render would have written. */
export function outputs(out: string) {
  writeFileSync(out, 'MP4-BYTES-0123456789')
  writeFileSync(out.replace(/\.mp4$/, '.srt'), '1\n')
  writeFileSync(out.replace(/\.mp4$/, '.render-log.json'), '{}')
}
