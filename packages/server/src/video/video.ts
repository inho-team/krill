// Runs the video engine (vengine). Renders and splits are queued as jobs and run one at a time;
// checks, previews, field lists and draft audio finish within the request. The engine is started with an argument array, without a shell.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import {
  isVideoJobOver,
  VIDEO_JOBS_KEPT,
  VIDEO_WAIT_MAX_SEC,
  type VideoCheck,
  type VideoCheckRequest,
  type VideoDraft,
  type VideoFrame,
  type VideoFrameRequest,
  type VideoJob,
  type VideoJobCreate,
  type VideoLink,
  type VideoModel,
  type VideoModelRequest,
  type VideoSnapshot,
  type VideoStatus,
} from '@pitter/protocol'
import { missingSentenceAudio } from './video-audio.js'
import { defaultOutput, outputPaths } from './video-output.js'
import { readSculta, SCULTA } from './sculta.js'
import type { Store } from '../storage/store.js'

/** Why a video command could not be accepted. status is the HTTP status. */
export class VideoError extends Error {
  constructor(
    readonly code: 'bad_request' | 'not_found' | 'video_unavailable' | 'conflict',
    message: string,
    /** The engine's exit code (when the engine refused). */
    readonly exit?: number | null,
  ) {
    super(message)
  }
  get status(): 400 | 404 {
    return this.code === 'not_found' ? 404 : 400
  }
}

/** The part of the started engine that the service uses (replaced with a fake in tests). */
export type EngineChild = Pick<ChildProcess, 'stdout' | 'stderr' | 'kill' | 'once' | 'exitCode' | 'signalCode'>
export type EngineSpawn = (bin: string, args: string[], env: NodeJS.ProcessEnv) => EngineChild

export type VideoOptions = {
  store: Pick<Store, 'videoJobs'>
  /** vengine executable. Without it, video features are unavailable. */
  engine: string | undefined
  /** Folder where the user keeps theme files (`<channel>.toml`). */
  themesDir: string
  log: (line: string) => void
  /** Finds the session that called the command. undefined if not known yet; once known, the caller calls refresh. */
  session?: (me: string) => VideoJob['session']
  spawn?: EngineSpawn
  /** PATH folders searched for required tools (for tests). */
  searchPath?: string[]
  now?: () => number
  newId?: () => string
  /** Time limit for short commands (ms). */
  quickMs?: number
  /** From SIGTERM to SIGKILL (ms). */
  killMs?: number
  /** Lifetime of output addresses (ms). */
  linkMs?: number
}

/** When started from Finder, the app has a short PATH. Puts the places with ffmpeg, whisper-cli and uv in front. */
const TOOL_DIRS = ['/opt/homebrew/bin', '/usr/local/bin']
const MESSAGE_MAX = 4000

type Running = { id: string; child: EngineChild; canceled: boolean; tail: string[] }
type Link = { path: string; expiresAt: number }

export class VideoService extends EventEmitter {
  private readonly jobs = new Map<string, VideoJob>()
  private readonly queue: { id: string; args: string[]; out?: string }[] = []
  private readonly links = new Map<string, Link>()
  private running: Running | undefined
  private closed = false
  private readonly now: () => number
  private readonly newId: () => string
  private readonly spawnEngine: EngineSpawn
  private readonly env: NodeJS.ProcessEnv
  private readonly dirs: string[]

  constructor(private readonly opts: VideoOptions) {
    super()
    this.now = opts.now ?? Date.now
    this.newId = opts.newId ?? (() => randomBytes(6).toString('hex'))
    this.spawnEngine =
      opts.spawn ?? ((bin, args, env) => spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] }) as EngineChild)
    const path = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
    this.dirs = opts.searchPath ?? [...TOOL_DIRS.filter((d) => !path.includes(d)), ...path]
    this.env = { ...process.env, PATH: this.dirs.join(delimiter) }
    for (const j of opts.store.videoJobs.list()) {
      // When the app quits, the engine ends too. Close running and queued jobs as failed.
      if (!isVideoJobOver(j.status)) {
        j.status = 'failed'
        j.error = { code: null, message: 'The app quit before it finished. Start it again.' }
        j.endedAt = this.now()
        delete j.progress
        opts.store.videoJobs.save(j.id, j, j.createdAt)
      }
      this.jobs.set(j.id, j)
    }
    this.trim()
  }

  status(): VideoStatus {
    const has = (name: string) => this.tool(name) !== undefined
    return {
      engine: !!this.opts.engine && existsSync(this.opts.engine),
      ffmpeg: has('ffmpeg'),
      whisper: has('whisper-cli'),
      uv: has('uv'),
      // sculta is a Node script, so node is needed too.
      sculta: has('sculta') && has('node'),
    }
  }

  /** Job list in creation order. The order stays the same when states change. */
  list(): VideoJob[] {
    return [...this.jobs.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }

  snapshot(): VideoSnapshot {
    return { status: this.status(), jobs: this.list().map((j) => this.withSession(j)) }
  }

  /** Sends the list again when a session becomes known. */
  refresh(): void {
    if ([...this.jobs.values()].some((j) => j.me)) this.emit('video', this.snapshot())
  }

  private withSession(job: VideoJob): VideoJob {
    const session = job.me ? this.opts.session?.(job.me) : undefined
    return session ? { ...job, session } : job
  }

  get(id: string): VideoJob {
    const job = this.jobs.get(id)
    if (!job) throw new VideoError('not_found', `No such video job: ${id}`)
    return job
  }

  create(input: VideoJobCreate): VideoJob {
    this.ready(input.kind === 'split')
    const episode = this.file(input.episode, 'episode.json')
    let args: string[]
    let out: string | undefined
    if (input.kind === 'render') {
      const final = input.final === true
      out = input.out ? this.path(input.out, 'output') : undefined
      if (out && !out.endsWith('.mp4')) throw new VideoError('bad_request', 'The output must be an .mp4 file.')
      args = ['render', episode, '--progress', '--themes', this.opts.themesDir]
      if (input.audio) args.push('--audio', this.path(input.audio, 'audio folder'))
      const missing = missingSentenceAudio(episode, input.audio)
      if (missing) throw new VideoError('bad_request', missing)
      if (final) args.push('--no-page-numbers')
    } else {
      args = ['narration', 'split', this.file(input.take, 'recording WAV'), episode]
    }
    const job: VideoJob = {
      id: this.newId(),
      kind: input.kind,
      episode,
      ...(input.kind === 'render' ? { final: input.final === true } : {}),
      status: 'queued',
      ...(input.me ? { me: input.me } : {}),
      createdAt: this.now(),
    }
    this.jobs.set(job.id, job)
    this.queue.push({ id: job.id, args, ...(out ? { out } : {}) })
    this.save(job)
    this.pump()
    return job
  }

  /** If queued, closes it as canceled right away; if running, ends the engine first. A job that already ended is left alone. */
  cancel(id: string): VideoJob {
    const job = this.get(id)
    if (isVideoJobOver(job.status)) return job
    const queued = this.queue.findIndex((q) => q.id === id)
    if (queued >= 0) {
      this.queue.splice(queued, 1)
      this.finish(job, 'canceled')
      return job
    }
    if (this.running?.id === id && !this.running.canceled) {
      this.running.canceled = true
      this.kill(this.running.child)
    }
    return job
  }

  /** Waits until the job ends or signal is aborted (for workflow nodes). */
  async until(id: string, signal: AbortSignal): Promise<VideoJob | undefined> {
    for (;;) {
      if (signal.aborted) return undefined
      const job = await this.wait(id, VIDEO_WAIT_MAX_SEC, signal)
      if (isVideoJobOver(job.status)) return job
    }
  }

  /** Waits until the job ends or seconds pass. */
  async wait(id: string, seconds: number, signal?: AbortSignal): Promise<VideoJob> {
    const job = this.get(id)
    if (isVideoJobOver(job.status) || seconds <= 0) return job
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.off('ended', onEnded)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const onEnded = (ended: string) => ended === id && done()
      const timer = setTimeout(done, seconds * 1000)
      this.on('ended', onEnded)
      signal?.addEventListener('abort', done, { once: true })
    })
    return this.get(id)
  }

  async schema(kind?: string): Promise<unknown> {
    this.ready()
    if (kind !== undefined && !/^[a-z0-9_]{1,40}$/.test(kind))
      throw new VideoError('bad_request', `Unknown kind: ${kind}`)
    const r = await this.quick(['schema', ...(kind ? [kind] : []), '--json'])
    if (r.code !== 0) throw new VideoError('bad_request', r.err || `Unknown kind: ${kind}`, r.code)
    return JSON.parse(r.out) as unknown
  }

  async check(q: VideoCheckRequest): Promise<VideoCheck> {
    this.ready()
    const args = ['check', this.file(q.episode, 'episode.json'), '--json', '--themes', this.opts.themesDir]
    if (q.audio) args.push('--audio', this.path(q.audio, 'audio folder'))
    if (q.deep) args.push('--deep')
    const r = await this.quick(args)
    const report = parseJson(r.out)
    if (!report || typeof report.ok !== 'boolean')
      throw new VideoError('bad_request', r.err || 'Could not check it.', r.code)
    // An episode being written can have its structure checked without WAVs. Only the detailed check for rendering blocks on them.
    const missing =
      q.deep && (report.audio === 'none' || report.audio === 'partial')
        ? missingSentenceAudio(q.episode, q.audio)
        : undefined
    const errors = issues(report.errors)
    const warnings = issues(report.warnings)
    if (missing) {
      const issue = errors.find((i) => i.code === 'missing_audio')
      if (issue) issue.message = missing
      else errors.push({ code: 'missing_audio', message: missing })
    }
    return {
      ok: report.ok && !missing,
      ...(typeof report.lines === 'number' ? { lines: report.lines } : {}),
      ...(typeof report.scenes === 'number' ? { scenes: report.scenes } : {}),
      ...(report.audio === 'ok' || report.audio === 'none' || report.audio === 'partial'
        ? { audio: report.audio }
        : {}),
      ...(typeof report.total_secs === 'number' ? { totalSecs: report.total_secs } : {}),
      errors,
      warnings: missing ? warnings.filter((i) => i.code !== 'no_audio') : warnings,
    }
  }

  async frame(q: VideoFrameRequest): Promise<VideoFrame> {
    this.ready()
    const out = this.path(q.out, 'output')
    if (!out.endsWith('.png')) throw new VideoError('bad_request', 'The output must be a .png file.')
    const args = ['frame', this.file(q.episode, 'episode.json'), '--at', q.at, '--out', out, '--json']
    args.push('--themes', this.opts.themesDir)
    if (q.audio) args.push('--audio', this.path(q.audio, 'audio folder'))
    if (q.final) args.push('--no-page-numbers')
    const r = await this.quick(args)
    const v = parseJson(r.out)
    if (r.code !== 0 || !v || v.ok !== true) throw new VideoError('bad_request', failure(v, r.err), r.code)
    return {
      out,
      time: Number(v.time),
      frame: Number(v.frame),
      scene: Number(v.scene),
      kind: typeof v.kind === 'string' ? v.kind : null,
      totalSecs: Number(v.total),
    }
  }

  /** Makes draft audio for checking before narration, in draft/audio next to the episode. */
  async draft(episodePath: string): Promise<VideoDraft> {
    this.ready()
    const episode = this.file(episodePath, 'episode.json')
    const r = await this.quick(['narration', 'draft', episode])
    if (r.code !== 0) throw new VideoError('bad_request', r.err || 'Could not make the draft audio.', r.code)
    const total = r.out.match(/임시 WAV (\d+)개\(합계 ([\d.]+)초\)/)
    return {
      audio: join(dirname(episode), 'draft/audio'),
      lines: Number(total?.[1] ?? 0),
      totalSecs: Number(total?.[2] ?? 0),
    }
  }

  /** Turns a `.sculta` model into a GLB. Replaces an earlier GLB only on success. The engine and ffmpeg are not needed. */
  async model(q: VideoModelRequest): Promise<VideoModel> {
    const sculta = this.tool('sculta')
    const looked = `Looked in: ${this.dirs.join(', ')}`
    if (!sculta)
      throw new VideoError(
        'video_unavailable',
        `sculta is missing. Install it with \`npm install -g ${SCULTA}\`. ${looked}`,
      )
    if (!this.tool('node'))
      throw new VideoError(
        'video_unavailable',
        `There is no node to run sculta (${sculta}). Node.js is required. ${looked}`,
      )
    const model = this.file(q.model, 'model')
    if (!model.endsWith('.sculta')) throw new VideoError('bad_request', 'The model must be a .sculta file.')
    const out = q.out ? this.path(q.out, 'output') : model.replace(/\.sculta$/, '.glb')
    if (!out.endsWith('.glb')) throw new VideoError('bad_request', 'The output must be a .glb file.')
    if (!existsSync(dirname(out)))
      throw new VideoError('bad_request', `The output folder does not exist: ${dirname(out)}`)
    if (existsSync(out) && !statSync(out).isFile())
      throw new VideoError('bad_request', `The output is not a file: ${out}`)

    const temp = join(dirname(out), `.${basename(out, '.glb')}.${randomBytes(6).toString('hex')}.glb`)
    try {
      const r = await this.quick(
        ['eval', model, '--unit', 'mm', '--scene', '--strict', '--critique', '--json', '--out', temp],
        sculta,
        'The model was not built within the time limit. Split the parts, or reduce the segments of circles and curved surfaces.',
      )
      const made = readSculta(
        r.code === 0 ? parseJson(r.out) : { ...parseJson(r.out), ok: false },
        r.err || `sculta ended (exit code ${r.code})`,
      )
      if ('error' in made) throw new VideoError('bad_request', made.error.slice(0, MESSAGE_MAX), r.code)
      if (!existsSync(temp)) throw new VideoError('bad_request', 'sculta did not write a GLB.')
      renameSync(temp, out)
      return { out, ...made }
    } finally {
      rmSync(temp, { force: true })
    }
  }

  /** Makes an address for downloading one output. Only names in the job's output list are allowed. */
  link(id: string, name: string): VideoLink {
    const job = this.get(id)
    if (!job.out || !job.outputs?.some((o) => o.name === name))
      throw new VideoError('not_found', `This job has no such file: ${name}`)
    const path = join(dirname(job.out), name)
    if (!existsSync(path)) throw new VideoError('not_found', `The file was deleted: ${name}`)
    const now = this.now()
    for (const [token, l] of this.links) if (l.expiresAt <= now) this.links.delete(token)
    const token = randomBytes(24).toString('hex')
    const expiresAt = now + (this.opts.linkMs ?? 10 * 60_000)
    this.links.set(token, { path, expiresAt })
    return { url: `/video-file/${token}`, expiresAt }
  }

  /** The file the address token points to. undefined if the token expired or is unknown. */
  linked(token: string): string | undefined {
    const l = this.links.get(token)
    return l && l.expiresAt > this.now() ? l.path : undefined
  }

  /** When the server shuts down: ends the running engine. Jobs are closed as failed at the next start. */
  close(): void {
    this.closed = true
    this.queue.length = 0
    if (this.running) this.kill(this.running.child)
  }

  private tool(name: string): string | undefined {
    return this.dirs.map((d) => join(d, name)).find((p) => existsSync(p))
  }

  private ready(split = false): void {
    const s = this.status()
    if (!s.engine) throw new VideoError('video_unavailable', 'This app does not include the video engine.')
    if (!s.ffmpeg)
      throw new VideoError('video_unavailable', 'ffmpeg is missing. Install it with \`brew install ffmpeg\`.')
    if (split && !s.whisper)
      throw new VideoError('video_unavailable', 'whisper-cli is missing. Install it with \`brew install whisper-cpp\`.')
    if (split && !s.uv) throw new VideoError('video_unavailable', 'uv is missing. Install it with \`brew install uv\`.')
  }

  private path(p: string, what: string): string {
    if (!isAbsolute(p)) throw new VideoError('bad_request', `The ${what} path must be absolute: ${p}`)
    return p
  }

  private file(p: string, what: string): string {
    const path = this.path(p, what)
    if (!existsSync(path) || !statSync(path).isFile())
      throw new VideoError('bad_request', `The ${what} file does not exist: ${p}`)
    return path
  }

  private save(job: VideoJob): void {
    this.opts.store.videoJobs.save(job.id, job, job.createdAt)
    this.emit('video', this.snapshot())
  }

  private trim(): void {
    const over = this.list().filter((j) => isVideoJobOver(j.status))
    for (const j of over.slice(0, Math.max(0, over.length - VIDEO_JOBS_KEPT))) {
      this.jobs.delete(j.id)
      this.opts.store.videoJobs.delete(j.id)
    }
  }

  private finish(job: VideoJob, status: VideoJob['status']): void {
    job.status = status
    job.endedAt = this.now()
    delete job.progress
    this.trim()
    this.save(job)
    this.emit('ended', job.id)
  }

  private kill(child: EngineChild): void {
    if (child.exitCode !== null || child.signalCode !== null) return
    const force = setTimeout(() => child.kill('SIGKILL'), this.opts.killMs ?? 5000)
    child.once('exit', () => clearTimeout(force))
    child.kill('SIGTERM')
  }

  private pump(): void {
    if (this.running || this.closed) return
    const next = this.queue.shift()
    if (!next) return
    const job = this.jobs.get(next.id)
    if (!job) return this.pump()
    if (job.kind === 'render') {
      next.out ??= defaultOutput(job, this.jobs.values())
      next.args.splice(3, 0, '--out', next.out)
    }
    const child = this.spawnEngine(this.opts.engine!, next.args, this.env)
    const run: Running = { id: job.id, child, canceled: false, tail: [] }
    this.running = run
    job.status = 'running'
    job.startedAt = this.now()
    this.save(job)

    let rest = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (d: string) => {
      const lines = (rest + d).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) this.onLine(job, run, line)
    })
    // If it cannot run (ENOENT, EACCES), only error arrives, without exit. Treat it like an end (once).
    let ended = false
    const end = (code: number | null, why?: string) => {
      if (ended) return
      ended = true
      if (rest) this.onLine(job, run, rest)
      if (this.running === run) this.running = undefined
      this.ended(job, run, next.out, code, why)
      this.pump()
    }
    child.once('error', (e: Error) => end(null, e.message))
    child.once('exit', (code: number | null) => end(code))
  }

  private onLine(job: VideoJob, run: Running, line: string): void {
    const text = line.trim()
    if (!text) return
    if (text.startsWith('{"type":"progress"')) {
      const p = parseJson(text)
      if (p && typeof p.frame === 'number' && typeof p.total === 'number') {
        job.progress = { frame: p.frame, total: p.total }
        // The engine emits at most once a second. It is not saved, only pushed to the screen.
        this.emit('video', this.snapshot())
      }
      return
    }
    run.tail.push(text)
    if (run.tail.length > 200) run.tail.shift()
  }

  private ended(job: VideoJob, run: Running, out: string | undefined, code: number | null, why?: string): void {
    if (this.closed) return
    if (run.canceled) return this.finish(job, 'canceled')
    // Leave out the engine's progress records (encoder=… and so on) and keep only lines meaningful to the user.
    const said = run.tail.filter(
      (l) => !/^(encoder|frame_format|frame_transport|render frames|scene_cache|audio_cache)\b/.test(l),
    )
    const message = said.join('\n').slice(-MESSAGE_MAX)
    // Exit code 3: the split finished, and some sentences have a low match.
    if (code === 0 || (code === 3 && job.kind === 'split')) {
      if (code === 3) job.warning = message
      if (out) {
        job.out = out
        job.outputs = outputPaths(out)
          .filter((p) => existsSync(p))
          .map((p) => ({ name: p.slice(dirname(p).length + 1), bytes: statSync(p).size }))
      }
      return this.finish(job, 'done')
    }
    job.error = { code, message: why ?? (message || `The engine ended (exit code ${code})`) }
    this.opts.log(`video job ${job.id} failed (exit code ${code})`)
    this.finish(job, 'failed')
  }

  /** Runs one short command to the end. If it passes the time limit, ends it and raises an error. */
  private quick(
    args: string[],
    bin = this.opts.engine!,
    late = 'The engine did not finish within the time limit.',
  ): Promise<{ code: number | null; out: string; err: string }> {
    return new Promise((resolve, reject) => {
      const child = this.spawnEngine(bin, args, this.env)
      let out = ''
      let err = ''
      let done = false
      const timeoutMs = this.opts.quickMs ?? (args[0] === 'frame' ? 10 * 60_000 : 60_000)
      const timer = setTimeout(() => {
        this.kill(child)
        settle(() => reject(new VideoError('bad_request', late)))
      }, timeoutMs)
      const settle = (fn: () => void) => {
        if (done) return
        done = true
        clearTimeout(timer)
        fn()
      }
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (d: string) => (out += d))
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (d: string) => (err += d))
      child.once('error', (e: Error) => settle(() => reject(new VideoError('video_unavailable', e.message))))
      // exit may fire before all output has arrived. Wait for close so long JSON is not cut.
      child.once('close', (code: number | null) =>
        settle(() => resolve({ code, out, err: err.trim().slice(-MESSAGE_MAX) })),
      )
    })
  }
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text.trim().split('\n').at(-1) ?? '')
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function issues(v: unknown): VideoCheck['errors'] {
  if (!Array.isArray(v)) return []
  return v.flatMap((i: unknown) => {
    if (!i || typeof i !== 'object') return []
    const o = i as Record<string, unknown>
    if (typeof o.message !== 'string') return []
    return [
      {
        code: typeof o.code === 'string' ? o.code : 'error',
        ...(typeof o.scene === 'number' ? { scene: o.scene } : {}),
        ...(typeof o.line === 'string' ? { line: o.line } : {}),
        message: o.message,
      },
    ]
  })
}

/** Text of a `--json` failure object, or standard error if there is none. */
function failure(v: Record<string, unknown> | undefined, err: string): string {
  const said = issues(v?.errors)
    .map((i) => i.message)
    .join('\n')
  return said || err || 'The engine refused the request.'
}
