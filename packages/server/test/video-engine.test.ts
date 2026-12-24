// 실제 vengine으로 예제 회차를 렌더한다. 엔진을 빌드하지 않았으면 건너뛴다
// (`node packages/video-engine/scripts/build.mjs`).
import { cpSync, existsSync, mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import type { VideoSnapshot } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { mountVideoFileRoute } from '../src/video-routes.js'
import { VideoService } from '../src/video.js'

const root = fileURLToPath(new URL('../../video-engine/', import.meta.url))
const engine = join(root, 'out/bin/vengine')

test.skipIf(!existsSync(engine))(
  '예제 회차를 임시 음성으로 검사하고 렌더해 재생 주소로 받는다',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-video-real-'))
    cpSync(join(root, 'examples/hello'), join(dir, 'hello'), { recursive: true })
    const episode = join(dir, 'hello/episode.json')
    const rows = new Map<string, unknown>()
    const video = new VideoService({
      store: {
        listDocs: () => [...rows.values()],
        saveDoc: (_k, id, v) => void rows.set(id, structuredClone(v)),
        deleteDoc: (_k, id) => void rows.delete(id),
      },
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
    // MP4의 첫 상자는 ftyp다.
    expect([head.status, await head.text()]).toEqual([206, 'ftyp'])
    video.close()
  },
  180_000,
)

test.skipIf(!existsSync(engine))(
  '렌더 중 취소하면 엔진이 끝나고 canceled가 된다',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-video-real-'))
    cpSync(join(root, 'examples/hello'), join(dir, 'hello'), { recursive: true })
    const episode = join(dir, 'hello/episode.json')
    const rows = new Map<string, unknown>()
    const video = new VideoService({
      store: {
        listDocs: () => [...rows.values()],
        saveDoc: (_k, id, v) => void rows.set(id, structuredClone(v)),
        deleteDoc: (_k, id) => void rows.delete(id),
      },
      engine,
      themesDir: join(dir, 'themes'),
      log: () => undefined,
    })
    const draft = await video.draft(episode)
    const job = video.create({ kind: 'render', episode, audio: draft.audio })
    // 첫 진행 줄이 온 뒤(렌더가 실제로 도는 중)에 취소한다.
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
