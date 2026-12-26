import { EventEmitter } from 'node:events'
import { tempStore } from './temp-store.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { Hono } from 'hono'
import { VIDEO_JOBS_KEPT, type VideoJob, type VideoSnapshot } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { mountVideoFileRoute, mountVideoRoutes } from '../src/video/video-routes.js'
import { VideoError, VideoService, type EngineChild } from '../src/video/video.js'

/** 가짜 엔진 한 번의 실행. 시험이 출력과 종료를 정한다. */
class FakeChild extends EventEmitter {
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
    // 출력이 먼저 읽히게 한 박자 쉰다.
    await new Promise((r) => setImmediate(r))
    this.exitCode = code
    this.signalCode = signal
    this.emit('exit', code, signal)
    this.emit('close', code, signal)
  }
}

function setup(over: { store?: ReturnType<typeof tempStore>; tools?: string[]; engine?: boolean } = {}) {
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

/** 렌더가 썼을 산출물을 만든다. */
function outputs(out: string) {
  writeFileSync(out, 'MP4-BYTES-0123456789')
  writeFileSync(out.replace(/\.mp4$/, '.srt'), '1\n')
  writeFileSync(out.replace(/\.mp4$/, '.render-log.json'), '{}')
}

test('렌더 작업을 엔진 인자로 띄우고 진행률과 산출물을 기록한다', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  expect(job.status).toBe('running')
  const out = join(dirname(t.episode), 'out.mp4')
  expect(t.children[0]!.args).toEqual([
    'render',
    t.episode,
    '--progress',
    '--out',
    out,
    '--themes',
    join(t.dir, 'themes'),
  ])
  // 앱의 PATH가 짧아도 엔진이 ffmpeg를 찾게 준비물 폴더를 넘긴다.
  expect(t.children[0]!.env.PATH).toBe(join(t.dir, 'bin'))

  t.children[0]!.err('encoder=libx264\n{"type":"progress","frame":10,"to')
  t.children[0]!.err('tal":40}\n')
  await new Promise((r) => setImmediate(r))
  expect(t.video.get(job.id).progress).toEqual({ frame: 10, total: 40 })
  expect(t.snaps.at(-1)!.jobs[0]!.progress).toEqual({ frame: 10, total: 40 })

  outputs(out)
  await t.children[0]!.exit(0)
  const done = t.video.get(job.id)
  expect(done.status).toBe('done')
  expect(done.progress).toBeUndefined()
  expect(done.out).toBe(out)
  expect(done.outputs).toEqual([
    { name: 'out.mp4', bytes: 20 },
    { name: 'out.srt', bytes: 2 },
    { name: 'out.render-log.json', bytes: 2 },
  ])
  expect(t.store.videoJobs.list()[0]!.status).toBe('done')
})

test('게시본은 장면 번호를 끄고 out.publish.mp4로 낸다', () => {
  const t = setup()
  t.video.create({ kind: 'render', episode: t.episode, final: true, audio: '/a/audio' })
  const args = t.children[0]!.args
  expect(args[4]).toBe(join(dirname(t.episode), 'out.publish.mp4'))
  expect(args.slice(-3)).toEqual(['--audio', '/a/audio', '--no-page-numbers'])
})

test('한 번에 하나만 돌리고 다음 작업은 줄을 선다', async () => {
  const t = setup()
  const a = t.video.create({ kind: 'render', episode: t.episode })
  const b = t.video.create({ kind: 'render', episode: t.episode, out: join(t.dir, 'b.mp4') })
  expect(t.children).toHaveLength(1)
  expect(t.video.get(b.id).status).toBe('queued')
  await t.children[0]!.exit(0)
  expect(t.video.get(a.id).status).toBe('done')
  expect(t.children).toHaveLength(2)
  expect(t.video.get(b.id).status).toBe('running')
  // 순서는 만든 순서 그대로다.
  expect(t.video.list().map((j) => j.id)).toEqual([a.id, b.id])
})

test('실패하면 엔진 종료 코드와 문구를 남기고 진행 기록 줄은 뺀다', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  t.children[0]!.err('encoder=libx264\n장면 2(chart): data가 비었다\n장면 3(map): 지도 데이터가 없다\n')
  await t.children[0]!.exit(2)
  expect(t.video.get(job.id)).toMatchObject({
    status: 'failed',
    error: { code: 2, message: '장면 2(chart): data가 비었다\n장면 3(map): 지도 데이터가 없다' },
  })
})

test('엔진을 실행하지 못하면 실패로 닫고 다음 작업으로 간다', async () => {
  const t = setup()
  const a = t.video.create({ kind: 'render', episode: t.episode })
  const b = t.video.create({ kind: 'render', episode: t.episode })
  t.children[0]!.emit('error', new Error('spawn EACCES'))
  expect(t.video.get(a.id)).toMatchObject({ status: 'failed', error: { code: null, message: 'spawn EACCES' } })
  expect(t.video.get(b.id).status).toBe('running')
})

test('도는 작업을 취소하면 그 엔진에 SIGTERM, 안 끝나면 SIGKILL을 보낸다', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  t.video.cancel(job.id)
  t.video.cancel(job.id)
  expect(t.children[0]!.signals).toEqual(['SIGTERM'])
  // 끝나기 전에는 아직 도는 중이다.
  expect(t.video.get(job.id).status).toBe('running')
  await new Promise((r) => setTimeout(r, 40))
  expect(t.children[0]!.signals).toEqual(['SIGTERM', 'SIGKILL'])
  await t.children[0]!.exit(null, 'SIGKILL')
  expect(t.video.get(job.id).status).toBe('canceled')
  expect(t.video.get(job.id).error).toBeUndefined()
})

test('줄 서 있는 작업은 엔진을 띄우지 않고 취소한다', async () => {
  const t = setup()
  t.video.create({ kind: 'render', episode: t.episode })
  const b = t.video.create({ kind: 'render', episode: t.episode })
  expect(t.video.cancel(b.id).status).toBe('canceled')
  await t.children[0]!.exit(0)
  expect(t.children).toHaveLength(1)
})

test('분할의 종료 코드 3은 끝난 것으로 보고 경고를 남긴다', async () => {
  const t = setup()
  const take = join(t.dir, 'take.wav')
  writeFileSync(take, '')
  const job = t.video.create({ kind: 'split', episode: t.episode, take })
  expect(t.children[0]!.args).toEqual(['narration', 'split', take, t.episode])
  t.children[0]!.err('일치도 0.8 미만 문장(파일은 썼다, 확인 필요):\n  n03 0.71\n')
  await t.children[0]!.exit(3)
  expect(t.video.get(job.id)).toMatchObject({ status: 'done', warning: expect.stringContaining('n03 0.71') })
})

test('준비물이 없으면 작업을 만들지 않고 이유를 알린다', () => {
  const none = setup({ engine: false })
  expect(none.video.status().engine).toBe(false)
  expect(() => none.video.create({ kind: 'render', episode: none.episode })).toThrow(/영상 엔진이/)
  const noFfmpeg = setup({ tools: [] })
  expect(() => noFfmpeg.video.create({ kind: 'render', episode: noFfmpeg.episode })).toThrow(/ffmpeg가 없다/)
  const noWhisper = setup({ tools: ['ffmpeg', 'uv'] })
  expect(noWhisper.video.status()).toEqual({ engine: true, ffmpeg: true, whisper: false, uv: true, sculta: false })
  expect(() => noWhisper.video.create({ kind: 'split', episode: noWhisper.episode, take: '/t.wav' })).toThrow(
    /whisper-cli가 없다/,
  )
  expect(noWhisper.children).toHaveLength(0)
})

test('상대 경로와 없는 파일을 거절한다', () => {
  const t = setup()
  expect(() => t.video.create({ kind: 'render', episode: 'episode.json' })).toThrow(/절대 경로/)
  expect(() => t.video.create({ kind: 'render', episode: join(t.dir, 'none.json') })).toThrow(/파일이 없다/)
  expect(() => t.video.create({ kind: 'render', episode: t.episode, out: join(t.dir, 'a.mov') })).toThrow(/\.mp4/)
  expect(t.children).toHaveLength(0)
})

test('앱을 다시 켜면 돌던 작업과 줄 서 있던 작업을 실패로 닫는다', async () => {
  const t = setup()
  const a = t.video.create({ kind: 'render', episode: t.episode })
  const b = t.video.create({ kind: 'render', episode: t.episode })
  t.video.close()
  expect(t.children[0]!.signals).toEqual(['SIGTERM'])
  await t.children[0]!.exit(null, 'SIGTERM')
  const again = setup({ store: t.store })
  for (const id of [a.id, b.id])
    expect(again.video.get(id)).toMatchObject({
      status: 'failed',
      error: { message: expect.stringContaining('앱이 꺼져') },
    })
  expect(again.children).toHaveLength(0)
})

test('끝난 작업은 최근 것만 남긴다', async () => {
  const t = setup()
  for (let i = 0; i < VIDEO_JOBS_KEPT + 3; i++) {
    t.video.create({ kind: 'render', episode: t.episode })
    await t.children.at(-1)!.exit(1)
  }
  expect(t.video.list()).toHaveLength(VIDEO_JOBS_KEPT)
  expect(t.video.list()[0]!.id).toBe('v4')
  expect(t.store.videoJobs.list()).toHaveLength(VIDEO_JOBS_KEPT)
})

test('wait는 작업이 끝나면 바로, 아니면 시간이 지나 돌아온다', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  expect((await t.video.wait(job.id, 0.03)).status).toBe('running')
  const waiting = t.video.wait(job.id, 30)
  await t.children[0]!.exit(0)
  expect((await waiting).status).toBe('done')
})

test('until은 끝날 때까지 기다리고, 신호가 끊기면 작업 없이 돌아온다', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  const stop = new AbortController()
  const aborted = t.video.until(job.id, stop.signal)
  stop.abort()
  expect(await aborted).toBeUndefined()
  const over = t.video.until(job.id, new AbortController().signal)
  await t.children[0]!.exit(1)
  expect((await over)!.status).toBe('failed')
})

test('검사 결과를 엔진의 JSON에서 읽는다', async () => {
  const t = setup()
  const checking = t.video.check({ episode: t.episode, deep: true })
  const c = t.children[0]!
  expect(c.args).toEqual(['check', t.episode, '--json', '--themes', join(t.dir, 'themes'), '--deep'])
  c.stdout.write(
    JSON.stringify({
      ok: false,
      verdict: 'invalid',
      lines: 4,
      scenes: 5,
      audio: 'none',
      total_secs: 17.2,
      errors: [{ code: 'scene', scene: 2, message: '장면 3(flow): 본문 형식 오류' }],
      warnings: [{ code: 'no_audio', message: '문장 WAV가 없다' }],
    }) + '\n',
  )
  await c.exit(2)
  expect(await checking).toEqual({
    ok: false,
    lines: 4,
    scenes: 5,
    audio: 'none',
    totalSecs: 17.2,
    errors: [{ code: 'scene', scene: 2, message: '장면 3(flow): 본문 형식 오류' }],
    warnings: [{ code: 'no_audio', message: '문장 WAV가 없다' }],
  })
})

test('짧은 명령이 제한 시간을 넘기면 엔진을 끝내고 오류를 낸다', async () => {
  const t = setup()
  const failing = t.video.schema().catch((e: unknown) => e)
  const e = await failing
  expect(e).toBeInstanceOf(VideoError)
  expect((e as Error).message).toMatch(/제한 시간/)
  expect(t.children[0]!.signals[0]).toBe('SIGTERM')
})

test('미리보기는 엔진이 거절한 이유를 그대로 전한다', async () => {
  const t = setup()
  const framing = t.video.frame({ episode: t.episode, at: 'n99.start', out: join(t.dir, 'f.png') }).catch((e) => e)
  t.children[0]!.stdout.write(
    '{"ok":false,"verdict":"invalid","errors":[{"code":"validation","message":"없는 문장 id: n99"}]}\n',
  )
  await t.children[0]!.exit(2)
  expect(((await framing) as Error).message).toBe('없는 문장 id: n99')
})

test('미리보기는 풀린 시각과 장면, 전체 길이를 준다', async () => {
  const t = setup()
  const out = join(t.dir, 'f.png')
  const framing = t.video.frame({ episode: t.episode, at: '2.0', out })
  t.children[0]!.stdout.write('{"ok":true,"time":2.0,"frame":60,"scene":0,"kind":"card","total":17.2}\n')
  await t.children[0]!.exit(0)
  expect(await framing).toEqual({ out, time: 2, frame: 60, scene: 0, kind: 'card', totalSecs: 17.2 })
})

/** sculta가 있는 기기와 모델 하나. */
function modeling() {
  const t = setup({ tools: ['sculta', 'node'], engine: false })
  const model = join(t.dir, 'ep', 'part.sculta')
  writeFileSync(model, '')
  const glb = join(t.dir, 'ep', 'part.glb')
  writeFileSync(glb, 'OLD')
  /** 가짜 sculta가 --out에 GLB를 쓰고 JSON을 낸 뒤 끝난다. */
  const answer = async (report: object, code = 0, write = true) => {
    const c = t.children.at(-1)!
    if (write) writeFileSync(c.args.at(-1)!, 'NEW')
    c.stdout.write(JSON.stringify(report) + '\n')
    await c.exit(code)
  }
  return { ...t, model, glb, answer, files: () => readdirSync(dirname(model)).sort() }
}
const part = { tris: 12, size: [10, 20, 30], watertight: true, verts: 8 }
const FILES = ['episode.json', 'part.glb', 'part.sculta']

test('모델: 임시 파일에 만든 뒤 GLB를 바꾸고, 지적은 종류별로 묶는다(엔진과 ffmpeg 없이)', async () => {
  const t = modeling()
  expect(t.video.status()).toMatchObject({ engine: false, sculta: true })
  const making = t.video.model({ model: t.model })
  const args = t.children[0]!.args
  expect(args.slice(0, -1)).toEqual([
    'eval',
    t.model,
    '--unit',
    'mm',
    '--scene',
    '--strict',
    '--critique',
    '--json',
    '--out',
  ])
  expect(args.at(-1)).not.toBe(t.glb)
  expect(dirname(args.at(-1)!)).toBe(dirname(t.glb))
  const finding = (p: string) => ({ code: 'PART_INTERSECTION', message: '겹친다', part: p, severity: 'warn' })
  await t.answer({
    ok: true,
    parts: { s0: part, s1: part },
    warnings: [],
    lint: { findings: [finding('s0<->s1'), finding('s0<->s2')] },
  })
  expect(await making).toEqual({
    out: t.glb,
    parts: ['s0', 's1'].map((name) => ({ name, size: [10, 20, 30], tris: 12 })),
    notes: [{ code: 'PART_INTERSECTION', message: '겹친다', parts: ['s0<->s1', 's0<->s2'] }],
  })
  expect(readFileSync(t.glb, 'utf8')).toBe('NEW')
  expect(t.files()).toEqual(FILES)
})

test.each([
  ['문법 오류', { ok: false, error: "line 2: expected ')'" }, 1, /모델 오류: line 2: expected/],
  [
    '열린 부품',
    { ok: true, parts: { a: { ...part, watertight: false } }, warnings: [], lint: { findings: [] } },
    0,
    /닫히지 않은 부품: a/,
  ],
  ['경고', { ok: true, parts: { a: part }, warnings: ['근사했다'], lint: { findings: [] } }, 0, /근사했다/],
  ['모르는 응답', { ok: true, pieces: 3 }, 0, /응답을 읽지 못했다.*"pieces":3/],
])('모델 실패(%s): 이유를 알리고 앞서 만든 GLB를 남긴다', async (_name, report, code, why) => {
  const t = modeling()
  const making = t.video.model({ model: t.model }).catch((e: unknown) => e)
  await t.answer(report, code)
  const e = await making
  expect(e).toBeInstanceOf(VideoError)
  expect((e as Error).message).toMatch(why)
  expect(readFileSync(t.glb, 'utf8')).toBe('OLD')
  expect(t.files()).toEqual(FILES)
})

test('모델이 제한 시간을 넘기면 끝내고 줄이는 방법을 알린다', async () => {
  const t = modeling()
  await expect(t.video.model({ model: t.model })).rejects.toThrow(/분할 수를 줄인다/)
  expect(t.children[0]!.signals[0]).toBe('SIGTERM')
  expect(readFileSync(t.glb, 'utf8')).toBe('OLD')
})

test('모델: sculta나 node가 없거나 경로가 틀리면 띄우지 않는다', async () => {
  const none = setup({ tools: ['node'] })
  await expect(none.video.model({ model: '/a.sculta' })).rejects.toThrow(/npm install -g sculta-3d@/)
  const noNode = setup({ tools: ['sculta'] })
  expect(noNode.video.status().sculta).toBe(false)
  await expect(noNode.video.model({ model: '/a.sculta' })).rejects.toThrow(/node가 없다/)
  const t = modeling()
  await expect(t.video.model({ model: 'part.sculta' })).rejects.toThrow(/절대 경로/)
  await expect(t.video.model({ model: t.episode })).rejects.toThrow(/\.sculta/)
  await expect(t.video.model({ model: t.model, out: join(t.dir, 'a.obj') })).rejects.toThrow(/\.glb/)
  await expect(t.video.model({ model: t.model, out: join(t.dir, 'none/a.glb') })).rejects.toThrow(/출력 폴더가 없다/)
  expect([...none.children, ...noNode.children, ...t.children]).toHaveLength(0)
})

test('산출물 주소는 그 작업의 파일만 가리키고 만료된다', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  const out = join(dirname(t.episode), 'out.mp4')
  outputs(out)
  await t.children[0]!.exit(0)
  expect(() => t.video.link(job.id, 'episode.json')).toThrow(/없는 파일/)
  expect(() => t.video.link(job.id, '../ep/out.mp4')).toThrow(/없는 파일/)
  const { url } = t.video.link(job.id, 'out.mp4')
  const token = url.split('/').at(-1)!
  expect(t.video.linked(token)).toBe(out)
  expect(t.video.linked('nope')).toBeUndefined()
  t.tick(2000)
  expect(t.video.linked(token)).toBeUndefined()
})

test('화면 라우트: 만들고 취소하고, 주소로 받은 파일은 Range를 지킨다', async () => {
  const t = setup()
  const app = new Hono()
  mountVideoFileRoute(app, t.video)
  mountVideoRoutes(app, t.video)
  const post = (path: string, body: object) =>
    app.request(`/api/v1/video${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect((await post('/jobs', { kind: 'render' })).status).toBe(400)
  expect((await post('/jobs', { kind: 'render', episode: t.episode, extra: 1 })).status).toBe(400)
  const bad = await post('/jobs', { kind: 'render', episode: 'relative.json' })
  expect([bad.status, ((await bad.json()) as { code: string }).code]).toEqual([400, 'bad_request'])
  const made = (await (await post('/jobs', { kind: 'render', episode: t.episode })).json()) as { job: VideoJob }
  expect(made.job.status).toBe('running')
  expect((await app.request('/api/v1/video/jobs/none')).status).toBe(404)
  const list = (await (await app.request('/api/v1/video/jobs')).json()) as { jobs: VideoJob[] }
  expect(list.jobs.map((j) => j.id)).toEqual([made.job.id])

  const out = join(dirname(t.episode), 'out.mp4')
  outputs(out)
  await t.children[0]!.exit(0)
  const link = (await (await post(`/jobs/${made.job.id}/link`, { name: 'out.mp4' })).json()) as { url: string }
  const whole = await app.request(link.url)
  expect([whole.status, whole.headers.get('content-type'), whole.headers.get('accept-ranges')]).toEqual([
    200,
    'video/mp4',
    'bytes',
  ])
  expect(await whole.text()).toBe('MP4-BYTES-0123456789')
  const part = await app.request(link.url, { headers: { range: 'bytes=4-8' } })
  expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 4-8/20', 'BYTES'])
  const tail = await app.request(link.url, { headers: { range: 'bytes=-4' } })
  expect([tail.status, await tail.text()]).toEqual([206, '6789'])
  const open = await app.request(link.url, { headers: { range: 'bytes=15-' } })
  expect(await open.text()).toBe('56789')
  expect((await app.request(link.url, { headers: { range: 'bytes=99-' } })).status).toBe(416)
  expect((await app.request('/video-file/unknown')).status).toBe(404)

  const failed = await post(`/jobs/${made.job.id}/link`, { name: 'secret.txt' })
  expect(failed.status).toBe(404)
  expect(existsSync(out)).toBe(true)
})

test('부른 세션을 알게 되면 목록에 붙이고, 저장한 기록에는 남기지 않는다', () => {
  const t = setup()
  t.video.create({ kind: 'render', episode: t.episode, me: 'root' })
  expect(t.snaps.at(-1)!.jobs[0]!.session).toBeUndefined()
  t.known.set('root', { hostId: 'h', sessionId: 's' })
  t.video.refresh()
  expect(t.snaps.at(-1)!.jobs[0]!.session).toEqual({ hostId: 'h', sessionId: 's' })
  expect(t.store.videoJobs.list()[0]).toMatchObject({ me: 'root' })
  expect(t.store.videoJobs.list()[0]!.session).toBeUndefined()
})

test('문장 WAV가 없으면 정밀 검사와 렌더 시작에서 파일명을 알려 주되 초안 작성은 허용한다', async () => {
  const t = setup()
  const episode = t.episode
  writeFileSync(episode, JSON.stringify({ lines: [{ id: 'intro' }, { id: 'n02' }] }))
  for (const deep of [false, true]) {
    const checking = t.video.check({ episode, deep })
    const child = t.children.at(-1)!
    child.stdout.write(JSON.stringify({ ok: true, audio: 'none', warnings: [{ code: 'no_audio', message: '없음' }] }))
    await child.exit(0)
    const result = await checking
    expect(result.ok).toBe(!deep)
    if (deep) {
      expect(result.errors[0]?.message).toContain('intro.wav, n02.wav')
      expect(result.warnings).toEqual([])
    }
  }
  expect(() => t.video.create({ kind: 'render', episode })).toThrow(/intro\.wav/)
  expect(t.video.list()).toEqual([])
  const audio = join(t.dir, 'draft', 'audio')
  mkdirSync(audio, { recursive: true })
  for (const name of ['intro.wav', 'n02.wav']) writeFileSync(join(audio, name), '')
  expect(t.video.create({ kind: 'render', episode, audio }).status).toBe('running')
})

test('회차의 상대 음성 폴더에서는 빠진 문장만 알리고 문장이 없는 무음 회차는 막지 않는다', async () => {
  const t = setup()
  const episode = t.episode
  const dir = join(dirname(episode), 'takes')
  mkdirSync(dir)
  writeFileSync(join(dir, 'n01.wav'), '')
  writeFileSync(episode, JSON.stringify({ audio_dir: 'takes', lines: [{ id: 'n01' }, { id: 'n02' }] }))
  const checking = t.video.check({ episode, deep: true })
  t.children[0]!.stdout.write(
    JSON.stringify({ ok: false, audio: 'partial', errors: [{ code: 'missing_audio', message: 'n02' }] }),
  )
  await t.children[0]!.exit(2)
  const { errors } = await checking
  expect(errors).toHaveLength(1)
  expect(errors[0]?.message).toContain('n02.wav')
  expect(errors[0]?.message).not.toContain('n01.wav')
  writeFileSync(join(dir, 'n02.wav'), '')
  expect(t.video.create({ kind: 'render', episode }).status).toBe('running')
  writeFileSync(episode, JSON.stringify({ lines: [] }))
  expect(t.video.create({ kind: 'render', episode }).status).toBe('queued')
})

test('같은 폴더에서 기본 렌더가 대기해도 두 작업의 링크와 크기, 부속 파일을 따로 유지한다', async () => {
  const t = setup()
  const app = new Hono()
  mountVideoFileRoute(app, t.video)
  const first = t.video.create({ kind: 'render', episode: t.episode })
  const second = t.video.create({ kind: 'render', episode: t.episode })
  const original = t.children[0]!.args[4]!
  outputs(original)
  await t.children[0]!.exit(0)
  const oldLink = t.video.link(first.id, 'out.mp4').url
  const oldCaption = t.video.link(first.id, 'out.srt').url
  const other = t.children[1]!.args[4]!
  expect(other).not.toBe(original)
  writeFileSync(other, 'SECOND')
  writeFileSync(other.replace(/\.mp4$/, '.srt'), 'new caption')
  await t.children[1]!.exit(0)
  const verify = async (url: string, expected: string) => {
    const res = await app.request(url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe(String(expected.length))
    expect(await res.text()).toBe(expected)
  }
  await verify(oldLink, 'MP4-BYTES-0123456789')
  await verify(oldCaption, '1\n')
  await verify(t.video.link(first.id, 'out.mp4').url, 'MP4-BYTES-0123456789')
  expect(first.outputs?.[0]?.bytes).toBe(20)
  expect(second.outputs?.[0]?.bytes).toBe(6)
  await verify(t.video.link(second.id, second.outputs![0]!.name).url, 'SECOND')
  const restored = setup({ store: t.store })
  const restoredApp = new Hono()
  mountVideoFileRoute(restoredApp, restored.video)
  const link = restored.video.link(first.id, 'out.mp4').url
  expect(await (await restoredApp.request(link)).text()).toBe('MP4-BYTES-0123456789')
})

test('기본 게시본은 기존 부속 파일을 건너뛰고 명시한 출력 경로는 그대로 쓴다', async () => {
  const t = setup()
  const dir = dirname(t.episode)
  const target = join(dir, 'out.publish.mp4')
  writeFileSync(join(dir, 'out.publish.mix.wav'), 'keep')
  t.video.create({ kind: 'render', episode: t.episode, final: true })
  expect(t.children[0]!.args[4]).not.toBe(target)
  expect(t.children[0]!.args).toContain('--no-page-numbers')
  await t.children[0]!.exit(0)
  writeFileSync(target, 'existing')
  t.video.create({ kind: 'render', episode: t.episode, final: true, out: target })
  expect(t.children[1]!.args[4]).toBe(target)
})

test('첫 렌더의 기존 주소와 재발급 주소는 다음 기본 렌더 후에도 첫 파일을 가리킨다', async () => {
  const t = setup()
  const request = { kind: 'render', episode: t.episode } as const
  const first = t.video.create(request)
  writeFileSync(t.children[0]!.args[4]!, 'FIRST')
  await t.children[0]!.exit(0)
  const link = () => t.video.link(first.id, 'out.mp4').url.split('/').at(-1)!
  const before = link()
  const second = t.video.create(request)
  writeFileSync(t.children[1]!.args[4]!, 'SECOND OUTPUT')
  await t.children[1]!.exit(0)
  expect(second.out).toBe(join(dirname(t.episode), 'out-2.mp4'))
  expect(first.outputs).toEqual([{ name: 'out.mp4', bytes: 5 }])
  expect(second.outputs).toEqual([{ name: 'out-2.mp4', bytes: 13 }])
  for (const token of [before, link()]) expect(readFileSync(t.video.linked(token)!, 'utf8')).toBe('FIRST')
})
