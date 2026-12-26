import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Hono } from 'hono'
import { VIDEO_JOBS_KEPT, type VideoJob } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { mountVideoFileRoute, mountVideoRoutes } from '../src/video/video-routes.js'
import { VideoError } from '../src/video/video.js'
import { outputs, setup } from './fake-video.js'

test('starts a render job with engine arguments and records the progress and the files made', async () => {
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
  // Passes the folder of the required tools so that the engine finds ffmpeg even when the app's PATH is short.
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

test('a publish render turns scene numbers off and writes out.publish.mp4', () => {
  const t = setup()
  t.video.create({ kind: 'render', episode: t.episode, final: true, audio: '/a/audio' })
  const args = t.children[0]!.args
  expect(args[4]).toBe(join(dirname(t.episode), 'out.publish.mp4'))
  expect(args.slice(-3)).toEqual(['--audio', '/a/audio', '--no-page-numbers'])
})

test('runs only one at a time, and the next job waits in line', async () => {
  const t = setup()
  const a = t.video.create({ kind: 'render', episode: t.episode })
  const b = t.video.create({ kind: 'render', episode: t.episode, out: join(t.dir, 'b.mp4') })
  expect(t.children).toHaveLength(1)
  expect(t.video.get(b.id).status).toBe('queued')
  await t.children[0]!.exit(0)
  expect(t.video.get(a.id).status).toBe('done')
  expect(t.children).toHaveLength(2)
  expect(t.video.get(b.id).status).toBe('running')
  // The order is the order of creation.
  expect(t.video.list().map((j) => j.id)).toEqual([a.id, b.id])
})

test("on failure, keeps the engine's exit code and text and leaves out the progress lines", async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  t.children[0]!.err('encoder=libx264\nscene 2 (chart): data is empty\nscene 3 (map): no map data\n')
  await t.children[0]!.exit(2)
  expect(t.video.get(job.id)).toMatchObject({
    status: 'failed',
    error: { code: 2, message: 'scene 2 (chart): data is empty\nscene 3 (map): no map data' },
  })
})

test('when the engine cannot run, closes the job as failed and goes on to the next', async () => {
  const t = setup()
  const a = t.video.create({ kind: 'render', episode: t.episode })
  const b = t.video.create({ kind: 'render', episode: t.episode })
  t.children[0]!.emit('error', new Error('spawn EACCES'))
  expect(t.video.get(a.id)).toMatchObject({ status: 'failed', error: { code: null, message: 'spawn EACCES' } })
  expect(t.video.get(b.id).status).toBe('running')
})

test('cancelling a running job sends SIGTERM to its engine, and SIGKILL when it does not end', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  t.video.cancel(job.id)
  t.video.cancel(job.id)
  expect(t.children[0]!.signals).toEqual(['SIGTERM'])
  // Until it ends, it is still running.
  expect(t.video.get(job.id).status).toBe('running')
  await new Promise((r) => setTimeout(r, 40))
  expect(t.children[0]!.signals).toEqual(['SIGTERM', 'SIGKILL'])
  await t.children[0]!.exit(null, 'SIGKILL')
  expect(t.video.get(job.id).status).toBe('canceled')
  expect(t.video.get(job.id).error).toBeUndefined()
})

test('a job waiting in line is cancelled without starting the engine', async () => {
  const t = setup()
  t.video.create({ kind: 'render', episode: t.episode })
  const b = t.video.create({ kind: 'render', episode: t.episode })
  expect(t.video.cancel(b.id).status).toBe('canceled')
  await t.children[0]!.exit(0)
  expect(t.children).toHaveLength(1)
})

test('exit code 3 of a split counts as done and leaves a warning', async () => {
  const t = setup()
  const take = join(t.dir, 'take.wav')
  writeFileSync(take, '')
  const job = t.video.create({ kind: 'split', episode: t.episode, take })
  expect(t.children[0]!.args).toEqual(['narration', 'split', take, t.episode])
  t.children[0]!.err('sentences with a match below 0.8 (the files were written, please check):\n  n03 0.71\n')
  await t.children[0]!.exit(3)
  expect(t.video.get(job.id)).toMatchObject({ status: 'done', warning: expect.stringContaining('n03 0.71') })
})

test('creates no job when a required tool is missing, and gives the reason', () => {
  const none = setup({ engine: false })
  expect(none.video.status().engine).toBe(false)
  expect(() => none.video.create({ kind: 'render', episode: none.episode })).toThrow(/video engine/)
  const noFfmpeg = setup({ tools: [] })
  expect(() => noFfmpeg.video.create({ kind: 'render', episode: noFfmpeg.episode })).toThrow(/ffmpeg is missing/)
  const noWhisper = setup({ tools: ['ffmpeg', 'uv'] })
  expect(noWhisper.video.status()).toEqual({ engine: true, ffmpeg: true, whisper: false, uv: true, sculta: false })
  expect(() => noWhisper.video.create({ kind: 'split', episode: noWhisper.episode, take: '/t.wav' })).toThrow(
    /whisper-cli is missing/,
  )
  expect(noWhisper.children).toHaveLength(0)
})

test('refuses relative paths and missing files', () => {
  const t = setup()
  expect(() => t.video.create({ kind: 'render', episode: 'episode.json' })).toThrow(/must be absolute/)
  expect(() => t.video.create({ kind: 'render', episode: join(t.dir, 'none.json') })).toThrow(/file does not exist/)
  expect(() => t.video.create({ kind: 'render', episode: t.episode, out: join(t.dir, 'a.mov') })).toThrow(/\.mp4/)
  expect(t.children).toHaveLength(0)
})

test('after an app restart, the running job and the waiting jobs are closed as failed', async () => {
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
      error: { message: expect.stringContaining('The app quit before it finished') },
    })
  expect(again.children).toHaveLength(0)
})

test('keeps only the recent finished jobs', async () => {
  const t = setup()
  for (let i = 0; i < VIDEO_JOBS_KEPT + 3; i++) {
    t.video.create({ kind: 'render', episode: t.episode })
    await t.children.at(-1)!.exit(1)
  }
  expect(t.video.list()).toHaveLength(VIDEO_JOBS_KEPT)
  expect(t.video.list()[0]!.id).toBe('v4')
  expect(t.store.videoJobs.list()).toHaveLength(VIDEO_JOBS_KEPT)
})

test('wait returns at once when the job ends, and otherwise when time runs out', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  expect((await t.video.wait(job.id, 0.03)).status).toBe('running')
  const waiting = t.video.wait(job.id, 30)
  await t.children[0]!.exit(0)
  expect((await waiting).status).toBe('done')
})

test('until waits to the end, and returns without a job when the signal is cut', async () => {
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

test("reads the check result from the engine's JSON", async () => {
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
      errors: [{ code: 'scene', scene: 2, message: 'scene 3 (flow): wrong body format' }],
      warnings: [{ code: 'no_audio', message: 'a sentence WAV is missing' }],
    }) + '\n',
  )
  await c.exit(2)
  expect(await checking).toEqual({
    ok: false,
    lines: 4,
    scenes: 5,
    audio: 'none',
    totalSecs: 17.2,
    errors: [{ code: 'scene', scene: 2, message: 'scene 3 (flow): wrong body format' }],
    warnings: [{ code: 'no_audio', message: 'a sentence WAV is missing' }],
  })
})

test('when a short command passes the time limit, ends the engine and raises an error', async () => {
  const t = setup()
  const failing = t.video.schema().catch((e: unknown) => e)
  const e = await failing
  expect(e).toBeInstanceOf(VideoError)
  expect((e as Error).message).toMatch(/time limit/)
  expect(t.children[0]!.signals[0]).toBe('SIGTERM')
})

test('a preview passes on the reason the engine refused unchanged', async () => {
  const t = setup()
  const framing = t.video.frame({ episode: t.episode, at: 'n99.start', out: join(t.dir, 'f.png') }).catch((e) => e)
  t.children[0]!.stdout.write(
    '{"ok":false,"verdict":"invalid","errors":[{"code":"validation","message":"unknown sentence id: n99"}]}\n',
  )
  await t.children[0]!.exit(2)
  expect(((await framing) as Error).message).toBe('unknown sentence id: n99')
})

test('a preview gives the resolved time, the scene and the total length', async () => {
  const t = setup()
  const out = join(t.dir, 'f.png')
  const framing = t.video.frame({ episode: t.episode, at: '2.0', out })
  t.children[0]!.stdout.write('{"ok":true,"time":2.0,"frame":60,"scene":0,"kind":"card","total":17.2}\n')
  await t.children[0]!.exit(0)
  expect(await framing).toEqual({ out, time: 2, frame: 60, scene: 0, kind: 'card', totalSecs: 17.2 })
})

/** A device with sculta, and one model. */
function modeling() {
  const t = setup({ tools: ['sculta', 'node'], engine: false })
  const model = join(t.dir, 'ep', 'part.sculta')
  writeFileSync(model, '')
  const glb = join(t.dir, 'ep', 'part.glb')
  writeFileSync(glb, 'OLD')
  /** The fake sculta writes a GLB to --out, prints JSON and ends. */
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

test('model: builds into a temporary file and then replaces the GLB, and groups findings by kind (without the engine and ffmpeg)', async () => {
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
  const finding = (p: string) => ({ code: 'PART_INTERSECTION', message: 'overlap', part: p, severity: 'warn' })
  await t.answer({
    ok: true,
    parts: { s0: part, s1: part },
    warnings: [],
    lint: { findings: [finding('s0<->s1'), finding('s0<->s2')] },
  })
  expect(await making).toEqual({
    out: t.glb,
    parts: ['s0', 's1'].map((name) => ({ name, size: [10, 20, 30], tris: 12 })),
    notes: [{ code: 'PART_INTERSECTION', message: 'overlap', parts: ['s0<->s1', 's0<->s2'] }],
  })
  expect(readFileSync(t.glb, 'utf8')).toBe('NEW')
  expect(t.files()).toEqual(FILES)
})

test.each([
  ['syntax error', { ok: false, error: "line 2: expected ')'" }, 1, /Model error: line 2: expected/],
  [
    'open part',
    { ok: true, parts: { a: { ...part, watertight: false } }, warnings: [], lint: { findings: [] } },
    0,
    /parts not closed: a/,
  ],
  ['warning', { ok: true, parts: { a: part }, warnings: ['approximated'], lint: { findings: [] } }, 0, /approximated/],
  ['unknown response', { ok: true, pieces: 3 }, 0, /Could not read the response.*"pieces":3/],
])('model failure (%s): gives the reason and keeps the GLB made earlier', async (_name, report, code, why) => {
  const t = modeling()
  const making = t.video.model({ model: t.model }).catch((e: unknown) => e)
  await t.answer(report, code)
  const e = await making
  expect(e).toBeInstanceOf(VideoError)
  expect((e as Error).message).toMatch(why)
  expect(readFileSync(t.glb, 'utf8')).toBe('OLD')
  expect(t.files()).toEqual(FILES)
})

test('when a model passes the time limit, ends it and tells how to make it smaller', async () => {
  const t = modeling()
  await expect(t.video.model({ model: t.model })).rejects.toThrow(/reduce the segments/)
  expect(t.children[0]!.signals[0]).toBe('SIGTERM')
  expect(readFileSync(t.glb, 'utf8')).toBe('OLD')
})

test('model: starts nothing when sculta or node is missing or a path is wrong', async () => {
  const none = setup({ tools: ['node'] })
  await expect(none.video.model({ model: '/a.sculta' })).rejects.toThrow(/npm install -g sculta-3d@/)
  const noNode = setup({ tools: ['sculta'] })
  expect(noNode.video.status().sculta).toBe(false)
  await expect(noNode.video.model({ model: '/a.sculta' })).rejects.toThrow(/There is no node/)
  const t = modeling()
  await expect(t.video.model({ model: 'part.sculta' })).rejects.toThrow(/must be absolute/)
  await expect(t.video.model({ model: t.episode })).rejects.toThrow(/\.sculta/)
  await expect(t.video.model({ model: t.model, out: join(t.dir, 'a.obj') })).rejects.toThrow(/\.glb/)
  await expect(t.video.model({ model: t.model, out: join(t.dir, 'none/a.glb') })).rejects.toThrow(
    /No such output folder/,
  )
  expect([...none.children, ...noNode.children, ...t.children]).toHaveLength(0)
})

test('an output address points only to files of that job, and expires', async () => {
  const t = setup()
  const job = t.video.create({ kind: 'render', episode: t.episode })
  const out = join(dirname(t.episode), 'out.mp4')
  outputs(out)
  await t.children[0]!.exit(0)
  expect(() => t.video.link(job.id, 'episode.json')).toThrow(/no such file/)
  expect(() => t.video.link(job.id, '../ep/out.mp4')).toThrow(/no such file/)
  const { url } = t.video.link(job.id, 'out.mp4')
  const token = url.split('/').at(-1)!
  expect(t.video.linked(token)).toBe(out)
  expect(t.video.linked('nope')).toBeUndefined()
  t.tick(2000)
  expect(t.video.linked(token)).toBeUndefined()
})

test('screen routes: create and cancel, and a file fetched by address respects Range', async () => {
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

test('once the calling session is known it is added to the list, and it is not left in the saved record', () => {
  const t = setup()
  t.video.create({ kind: 'render', episode: t.episode, me: 'root' })
  expect(t.snaps.at(-1)!.jobs[0]!.session).toBeUndefined()
  t.known.set('root', { hostId: 'h', sessionId: 's' })
  t.video.refresh()
  expect(t.snaps.at(-1)!.jobs[0]!.session).toEqual({ hostId: 'h', sessionId: 's' })
  expect(t.store.videoJobs.list()[0]).toMatchObject({ me: 'root' })
  expect(t.store.videoJobs.list()[0]!.session).toBeUndefined()
})
