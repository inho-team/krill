// 영상 엔진(vengine) 실행기. 렌더와 분할은 작업으로 줄을 세워 한 번에 하나만 돌리고,
// 검사·미리보기·필드 목록·임시 음성은 요청 안에서 끝낸다. 엔진은 셸 없이 인자 배열로 띄운다.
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
import { readSculta, SCULTA } from './sculta.js'
import type { Store } from '../storage/store.js'

/** 영상 명령을 받지 못한 이유. status는 HTTP 상태다. */
export class VideoError extends Error {
  constructor(
    readonly code: 'bad_request' | 'not_found' | 'video_unavailable' | 'conflict',
    message: string,
    /** 엔진의 종료 코드(엔진이 거절했을 때). */
    readonly exit?: number | null,
  ) {
    super(message)
  }
  get status(): 400 | 404 {
    return this.code === 'not_found' ? 404 : 400
  }
}

/** 띄운 엔진에서 서비스가 쓰는 부분(시험에서 가짜로 바꾼다). */
export type EngineChild = Pick<ChildProcess, 'stdout' | 'stderr' | 'kill' | 'once' | 'exitCode' | 'signalCode'>
export type EngineSpawn = (bin: string, args: string[], env: NodeJS.ProcessEnv) => EngineChild

export type VideoOptions = {
  store: Pick<Store, 'videoJobs'>
  /** vengine 실행 파일. 없으면 영상 기능을 쓸 수 없다. */
  engine: string | undefined
  /** 사용자가 테마 파일(`<channel>.toml`)을 두는 폴더. */
  themesDir: string
  log: (line: string) => void
  /** 명령을 부른 세션을 찾는다. 아직 모르면 undefined이고, 알게 되면 부르는 쪽이 refresh한다. */
  session?: (me: string) => VideoJob['session']
  spawn?: EngineSpawn
  /** 준비물을 찾는 PATH 폴더(시험용). */
  searchPath?: string[]
  now?: () => number
  newId?: () => string
  /** 짧은 명령의 제한 시간(ms). */
  quickMs?: number
  /** SIGTERM 뒤 SIGKILL까지(ms). */
  killMs?: number
  /** 산출물 주소의 수명(ms). */
  linkMs?: number
}

/** 앱은 Finder에서 켜면 PATH가 짧다. ffmpeg·whisper-cli·uv가 있는 곳을 앞에 붙인다. */
const TOOL_DIRS = ['/opt/homebrew/bin', '/usr/local/bin']
const OUTPUT_SUFFIXES = ['mp4', 'srt', 'narration.wav', 'mix.wav', 'render-log.json']
const MESSAGE_MAX = 4000

const outputPaths = (out: string) => OUTPUT_SUFFIXES.map((suffix) => out.replace(/\.mp4$/, '.' + suffix))

/** 이전 작업이 끝난 뒤 기본 이름을 고른다. MP4가 지워져도 기록과 부속 파일은 보존한다. */
function defaultOutput(job: VideoJob, jobs: Iterable<VideoJob>): string {
  const used = new Set(Array.from(jobs, (j) => j.out))
  const dir = dirname(job.episode)
  const suffix = job.final ? '.publish.mp4' : '.mp4'
  for (let n = 1; ; n++) {
    const out = join(dir, (n === 1 ? 'out' : 'out-' + n) + suffix)
    if (!used.has(out) && !outputPaths(out).some((file) => existsSync(file))) return out
  }
}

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
      // 앱이 꺼지면 엔진도 끝난다. 돌던 작업과 줄 서 있던 작업은 실패로 닫는다.
      if (!isVideoJobOver(j.status)) {
        j.status = 'failed'
        j.error = { code: null, message: '앱이 꺼져 끝내지 못했다. 다시 시작한다.' }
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
      // sculta는 Node 스크립트라 node도 있어야 돈다.
      sculta: has('sculta') && has('node'),
    }
  }

  /** 만든 순서의 작업 목록. 상태가 바뀌어도 순서는 그대로다. */
  list(): VideoJob[] {
    return [...this.jobs.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }

  snapshot(): VideoSnapshot {
    return { status: this.status(), jobs: this.list().map((j) => this.withSession(j)) }
  }

  /** 세션을 새로 알게 됐을 때 목록을 다시 보낸다. */
  refresh(): void {
    if ([...this.jobs.values()].some((j) => j.me)) this.emit('video', this.snapshot())
  }

  private withSession(job: VideoJob): VideoJob {
    const session = job.me ? this.opts.session?.(job.me) : undefined
    return session ? { ...job, session } : job
  }

  get(id: string): VideoJob {
    const job = this.jobs.get(id)
    if (!job) throw new VideoError('not_found', `없는 영상 작업: ${id}`)
    return job
  }

  create(input: VideoJobCreate): VideoJob {
    this.ready(input.kind === 'split')
    const episode = this.file(input.episode, 'episode.json')
    let args: string[]
    let out: string | undefined
    if (input.kind === 'render') {
      const final = input.final === true
      out = input.out ? this.path(input.out, '출력') : undefined
      if (out && !out.endsWith('.mp4')) throw new VideoError('bad_request', '출력은 .mp4 파일이어야 한다.')
      args = ['render', episode, '--progress', '--themes', this.opts.themesDir]
      if (input.audio) args.push('--audio', this.path(input.audio, '음성 폴더'))
      const missing = missingSentenceAudio(episode, input.audio)
      if (missing) throw new VideoError('bad_request', missing)
      if (final) args.push('--no-page-numbers')
    } else {
      args = ['narration', 'split', this.file(input.take, '녹음 WAV'), episode]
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

  /** 줄 서 있으면 바로, 돌고 있으면 엔진을 끝내고 취소로 닫는다. 이미 끝난 작업은 그대로 둔다. */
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

  /** 작업이 끝나거나 signal이 끊길 때까지 기다린다(워크플로 노드용). */
  async until(id: string, signal: AbortSignal): Promise<VideoJob | undefined> {
    for (;;) {
      if (signal.aborted) return undefined
      const job = await this.wait(id, VIDEO_WAIT_MAX_SEC, signal)
      if (isVideoJobOver(job.status)) return job
    }
  }

  /** 작업이 끝나거나 seconds가 지날 때까지 기다린다. */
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
      throw new VideoError('bad_request', `모르는 종류: ${kind}`)
    const r = await this.quick(['schema', ...(kind ? [kind] : []), '--json'])
    if (r.code !== 0) throw new VideoError('bad_request', r.err || `모르는 종류: ${kind}`, r.code)
    return JSON.parse(r.out) as unknown
  }

  async check(q: VideoCheckRequest): Promise<VideoCheck> {
    this.ready()
    const args = ['check', this.file(q.episode, 'episode.json'), '--json', '--themes', this.opts.themesDir]
    if (q.audio) args.push('--audio', this.path(q.audio, '음성 폴더'))
    if (q.deep) args.push('--deep')
    const r = await this.quick(args)
    const report = parseJson(r.out)
    if (!report || typeof report.ok !== 'boolean')
      throw new VideoError('bad_request', r.err || '검사하지 못했다.', r.code)
    // 작성 중인 회차는 WAV 없이도 구조를 검사할 수 있다. 렌더용 정밀 검사에서만 막는다.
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
    const out = this.path(q.out, '출력')
    if (!out.endsWith('.png')) throw new VideoError('bad_request', '출력은 .png 파일이어야 한다.')
    const args = ['frame', this.file(q.episode, 'episode.json'), '--at', q.at, '--out', out, '--json']
    args.push('--themes', this.opts.themesDir)
    if (q.audio) args.push('--audio', this.path(q.audio, '음성 폴더'))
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

  /** 내레이션 전 확인용 임시 음성을 episode 옆 draft/audio에 만든다. */
  async draft(episodePath: string): Promise<VideoDraft> {
    this.ready()
    const episode = this.file(episodePath, 'episode.json')
    const r = await this.quick(['narration', 'draft', episode])
    if (r.code !== 0) throw new VideoError('bad_request', r.err || '임시 음성을 만들지 못했다.', r.code)
    const total = r.out.match(/임시 WAV (\d+)개\(합계 ([\d.]+)초\)/)
    return {
      audio: join(dirname(episode), 'draft/audio'),
      lines: Number(total?.[1] ?? 0),
      totalSecs: Number(total?.[2] ?? 0),
    }
  }

  /** `.sculta` 모델을 GLB로 만든다. 성공했을 때만 앞서 만든 GLB를 바꾼다. 엔진과 ffmpeg는 필요 없다. */
  async model(q: VideoModelRequest): Promise<VideoModel> {
    const sculta = this.tool('sculta')
    const looked = `찾은 곳: ${this.dirs.join(', ')}`
    if (!sculta)
      throw new VideoError('video_unavailable', `sculta가 없다. \`npm install -g ${SCULTA}\`로 설치한다. ${looked}`)
    if (!this.tool('node'))
      throw new VideoError('video_unavailable', `sculta(${sculta})를 돌릴 node가 없다. Node.js가 필요하다. ${looked}`)
    const model = this.file(q.model, '모델')
    if (!model.endsWith('.sculta')) throw new VideoError('bad_request', '모델은 .sculta 파일이어야 한다.')
    const out = q.out ? this.path(q.out, '출력') : model.replace(/\.sculta$/, '.glb')
    if (!out.endsWith('.glb')) throw new VideoError('bad_request', '출력은 .glb 파일이어야 한다.')
    if (!existsSync(dirname(out))) throw new VideoError('bad_request', `출력 폴더가 없다: ${dirname(out)}`)
    if (existsSync(out) && !statSync(out).isFile()) throw new VideoError('bad_request', `출력이 파일이 아니다: ${out}`)

    const temp = join(dirname(out), `.${basename(out, '.glb')}.${randomBytes(6).toString('hex')}.glb`)
    try {
      const r = await this.quick(
        ['eval', model, '--unit', 'mm', '--scene', '--strict', '--critique', '--json', '--out', temp],
        sculta,
        '모델이 제한 시간 안에 만들어지지 않았다. 부품을 나누거나 원과 곡면의 분할 수를 줄인다.',
      )
      const made = readSculta(
        r.code === 0 ? parseJson(r.out) : { ...parseJson(r.out), ok: false },
        r.err || `sculta가 끝났다(종료 코드 ${r.code})`,
      )
      if ('error' in made) throw new VideoError('bad_request', made.error.slice(0, MESSAGE_MAX), r.code)
      if (!existsSync(temp)) throw new VideoError('bad_request', 'sculta가 GLB를 쓰지 않았다.')
      renameSync(temp, out)
      return { out, ...made }
    } finally {
      rmSync(temp, { force: true })
    }
  }

  /** 산출물 하나를 받을 주소를 만든다. 작업의 산출물 목록에 있는 이름만 된다. */
  link(id: string, name: string): VideoLink {
    const job = this.get(id)
    if (!job.out || !job.outputs?.some((o) => o.name === name))
      throw new VideoError('not_found', `이 작업에 없는 파일: ${name}`)
    const path = join(dirname(job.out), name)
    if (!existsSync(path)) throw new VideoError('not_found', `파일이 지워졌다: ${name}`)
    const now = this.now()
    for (const [token, l] of this.links) if (l.expiresAt <= now) this.links.delete(token)
    const token = randomBytes(24).toString('hex')
    const expiresAt = now + (this.opts.linkMs ?? 10 * 60_000)
    this.links.set(token, { path, expiresAt })
    return { url: `/video-file/${token}`, expiresAt }
  }

  /** 주소의 토큰이 가리키는 파일. 만료됐거나 모르는 토큰이면 undefined. */
  linked(token: string): string | undefined {
    const l = this.links.get(token)
    return l && l.expiresAt > this.now() ? l.path : undefined
  }

  /** 서버를 끌 때: 도는 엔진을 끝낸다. 작업은 다음에 켤 때 실패로 닫힌다. */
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
    if (!s.engine) throw new VideoError('video_unavailable', '영상 엔진이 이 앱에 들어 있지 않다.')
    if (!s.ffmpeg) throw new VideoError('video_unavailable', 'ffmpeg가 없다. `brew install ffmpeg`로 설치한다.')
    if (split && !s.whisper)
      throw new VideoError('video_unavailable', 'whisper-cli가 없다. `brew install whisper-cpp`로 설치한다.')
    if (split && !s.uv) throw new VideoError('video_unavailable', 'uv가 없다. `brew install uv`로 설치한다.')
  }

  private path(p: string, what: string): string {
    if (!isAbsolute(p)) throw new VideoError('bad_request', `${what} 경로는 절대 경로여야 한다: ${p}`)
    return p
  }

  private file(p: string, what: string): string {
    const path = this.path(p, what)
    if (!existsSync(path) || !statSync(path).isFile()) throw new VideoError('bad_request', `${what} 파일이 없다: ${p}`)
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
    // 실행하지 못하면(ENOENT·EACCES) exit 없이 error만 온다. 끝난 것과 같이 다룬다(한 번만).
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
        // 엔진이 1초에 한 번 이하로 낸다. 저장하지 않고 화면에만 민다.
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
    // 엔진의 진행 기록(encoder=… 등)은 빼고 사용자에게 뜻이 있는 줄만 남긴다.
    const said = run.tail.filter(
      (l) => !/^(encoder|frame_format|frame_transport|render frames|scene_cache|audio_cache)\b/.test(l),
    )
    const message = said.join('\n').slice(-MESSAGE_MAX)
    // 종료 코드 3: 분할은 끝났고 일치도가 낮은 문장이 있다.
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
    job.error = { code, message: why ?? (message || `엔진이 끝났다(종료 코드 ${code})`) }
    this.opts.log(`영상 작업 ${job.id} 실패(종료 코드 ${code})`)
    this.finish(job, 'failed')
  }

  /** 짧은 명령 하나를 끝까지 돌린다. 제한 시간을 넘기면 끝내고 오류를 낸다. */
  private quick(
    args: string[],
    bin = this.opts.engine!,
    late = '엔진이 제한 시간 안에 끝나지 않았다.',
  ): Promise<{ code: number | null; out: string; err: string }> {
    return new Promise((resolve, reject) => {
      const child = this.spawnEngine(bin, args, this.env)
      let out = ''
      let err = ''
      let done = false
      const timer = setTimeout(() => {
        this.kill(child)
        settle(() => reject(new VideoError('bad_request', late)))
      }, this.opts.quickMs ?? 60_000)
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
      // exit는 출력이 다 오기 전에 날 수 있다. 긴 JSON이 잘리지 않게 close를 기다린다.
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

/** `--json` 실패 객체의 문구. 없으면 표준 오류. */
function failure(v: Record<string, unknown> | undefined, err: string): string {
  const said = issues(v?.errors)
    .map((i) => i.message)
    .join('\n')
  return said || err || '엔진이 요청을 거절했다.'
}
