// Renders the example episode with the real vengine. Skipped when the engine was not built
// (`node packages/video-engine/scripts/build.mjs`).
import { tempStore } from './temp-store.js'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import type { VideoSnapshot } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { mountVideoFileRoute } from '../src/video/video-routes.js'
import { VideoService } from '../src/video/video.js'

const root = fileURLToPath(new URL('../../video-engine/', import.meta.url))
const engine = join(root, 'out/bin/vengine')

test.skipIf(!existsSync(engine))(
  'checks and renders the example episode with temporary voice and fetches it from the playback address',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-video-real-'))
    cpSync(join(root, 'examples/hello'), join(dir, 'hello'), { recursive: true })
    const episode = join(dir, 'hello/episode.json')
    const video = new VideoService({
      store: tempStore(),
      engine,
      themesDir: join(dir, 'themes'),
      log: () => undefined,
    })
    const progress: number[] = []
    video.on('video', (s: VideoSnapshot) => {
      const p = s.jobs[0]?.progress
      if (p) progress.push(p.frame / p.total)
    })

    expect(await video.schema('chart')).toMatchObject({ name: 'chart' })
    expect(await video.schema('overlay')).toMatchObject({ name: 'overlay', types: expect.any(Array) })
    expect(Object.keys((await video.schema()) as object)).toContain('kinds')
    const before = await video.check({ episode })
    expect(before).toMatchObject({ ok: true, audio: 'none', scenes: 5 })

    const draft = await video.draft(episode)
    expect(draft).toMatchObject({ audio: join(dir, 'hello/draft/audio'), lines: 4 })
    const checked = await video.check({ episode, audio: draft.audio, deep: true })
    expect(checked).toMatchObject({ ok: true, audio: 'ok', errors: [] })
    expect(checked.totalSecs).toBeGreaterThan(5)

    const png = join(dir, 'frame.png')
    const frame = await video.frame({ episode, at: 'n04.end-0.3', out: png, audio: draft.audio })
    expect(frame).toMatchObject({ scene: 3, kind: 'chart' })
    expect(frame.totalSecs).toBeCloseTo(checked.totalSecs!, 0)
    expect(statSync(png).size).toBeGreaterThan(1000)
    await expect(video.frame({ episode, at: 'n99.start', out: png, audio: draft.audio })).rejects.toThrow(/n99/)

    const job = video.create({ kind: 'render', episode, audio: draft.audio })
    let done = video.get(job.id)
    for (let i = 0; i < 6 && done.status === 'running'; i++) done = await video.wait(job.id, 30)
    expect(done.error).toBeUndefined()
    expect(done.status).toBe('done')
    expect(done.outputs!.map((o) => o.name)).toEqual([
      'out.mp4',
      'out.srt',
      'out.narration.wav',
      'out.mix.wav',
      'out.render-log.json',
    ])
    expect(progress.at(-1)).toBe(1)

    const app = new Hono()
    mountVideoFileRoute(app, video)
    const head = await app.request(video.link(job.id, 'out.mp4').url, { headers: { range: 'bytes=4-7' } })
    // The first box of an MP4 is ftyp.
    expect([head.status, await head.text()]).toEqual([206, 'ftyp'])
    video.close()
  },
  180_000,
)

test.skipIf(!existsSync(engine))(
  'cancelling during a render ends the engine and becomes canceled',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-video-real-'))
    cpSync(join(root, 'examples/hello'), join(dir, 'hello'), { recursive: true })
    const episode = join(dir, 'hello/episode.json')
    const video = new VideoService({
      store: tempStore(),
      engine,
      themesDir: join(dir, 'themes'),
      log: () => undefined,
    })
    const draft = await video.draft(episode)
    const job = video.create({ kind: 'render', episode, audio: draft.audio })
    // Cancels after the first progress line (while the render is really running).
    await new Promise<void>((resolve) => {
      const on = (s: VideoSnapshot) => {
        if (!s.jobs[0]?.progress) return
        video.off('video', on)
        resolve()
      }
      video.on('video', on)
    })
    video.cancel(job.id)
    const ended = await video.wait(job.id, 20)
    expect(ended.status).toBe('canceled')
    expect(existsSync(join(dir, 'hello/out.render-log.json'))).toBe(false)
  },
  60_000,
)

// Sculta is not in the repository, so CI does not have it. Runs only on devices where it is installed.
const installed = (name: string) =>
  ['/opt/homebrew/bin', ...(process.env.PATH ?? '').split(':')].some((d) => existsSync(join(d, name)))
test.skipIf(!existsSync(engine) || !installed('sculta') || !installed('node'))(
  'makes a GLB with the real sculta, and a scene check passes with its part names',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-video-real-'))
    cpSync(join(root, 'examples/model3d'), dir, { recursive: true })
    const glb = join(dir, 'bracket.glb')
    rmSync(glb)
    const video = new VideoService({ store: tempStore(), engine, themesDir: join(dir, 'themes'), log: () => undefined })
    const made = await video.model({ model: join(dir, 'bracket.sculta') })
    expect(made.out).toBe(glb)
    expect(made.parts.map((p) => p.name).sort()).toEqual(['bolt', 'bracket'])
    const size = made.parts.find((p) => p.name === 'bracket')!.size
    for (const [i, mm] of [60, 44, 10].entries()) expect(size[i]).toBeCloseTo(mm, 6)

    const episode = join(dir, 'episode.json')
    const { audio } = await video.draft(episode)
    expect(await video.check({ episode, audio, deep: true })).toMatchObject({ ok: true, errors: [] })

    const before = readFileSync(glb)
    writeFileSync(join(dir, 'bracket.sculta'), 'a = box(1,2')
    await expect(video.model({ model: join(dir, 'bracket.sculta') })).rejects.toThrow(/line \d+/)
    expect(readFileSync(glb).equals(before)).toBe(true)

    // With many parts, the JSON is read to the end even when it is longer than the pipe buffer (64 KB).
    const many = Array.from({ length: 200 }, (_, i) => `p${i} = box(1,1,1,at=(${i * 2},0,0))`).join('\n')
    writeFileSync(join(dir, 'many.sculta'), many)
    expect((await video.model({ model: join(dir, 'many.sculta') })).parts).toHaveLength(200)
  },
  120_000,
)
