import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { VideoJob } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, videoJob as done } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/video'
const running: VideoJob = {
  id: done.id,
  kind: 'render',
  episode: done.episode,
  status: 'running',
  progress: { frame: 30, total: 120 },
  createdAt: 1,
  startedAt: 2,
}

test('requirements: 0 only with the engine and ffmpeg', async () => {
  const ok = rig()
  expect(await run(['video', 'status'], ok.io)).toBe(0)
  expect(ok.out()).toBe('Engine: yes\nffmpeg: yes\nwhisper: yes\nuv: yes\nsculta: yes\n')
  const none = rig({ reply: { engine: true, ffmpeg: false, whisper: false, uv: true, sculta: false } })
  expect(await run(['video', 'status'], none.io)).toBe(1)
  expect(none.out()).toContain('! ffmpeg is missing, so videos cannot be made.')
  expect(none.out()).toContain('! whisper or uv is missing, so recordings cannot be split')
  expect(none.out()).toContain('! sculta or node is missing, so 3D models cannot be made')
  // sculta is needed only to make models.
  const noSculta = rig({ reply: { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: false } })
  expect(await run(['video', 'status'], noSculta.io)).toBe(0)
})

test('field list: puts the kind in the address and prints the received JSON', async () => {
  const all = rig()
  expect(await run(['video', 'schema'], all.io)).toBe(0)
  expect(all.calls).toMatchObject([{ method: 'GET', url: `${BASE}/schema` }])
  const one = rig()
  expect(await run(['video', 'schema', 'chart', '--json'], one.io)).toBe(0)
  expect(one.calls[0]!.url).toBe(`${BASE}/schema?kind=chart`)
  expect(one.out()).toBe('{"kinds":["card","chart"]}\n')
})

test('check: resolves relative paths from the calling folder, and exits with 1 when there are problems', async () => {
  const ok = rig()
  expect(await run(['video', 'check', 'ep/episode.json', '--audio', '../a', '--deep'], ok.io)).toBe(0)
  expect(ok.calls[0]!.body).toEqual({ episode: '/p/krill/src/ep/episode.json', audio: '/p/krill/a', deep: true })
  expect(ok.out()).toBe('Check passed. Sentences: 4, scenes: 5, 8.2 seconds\n')
  const bad = rig({
    reply: {
      ok: false,
      lines: 4,
      scenes: 5,
      audio: 'none',
      errors: [{ code: 'unknown_field', scene: 2, message: 'text is an unknown field' }],
      warnings: [{ code: 'no_bgm', message: 'There is no background music' }],
    },
  })
  expect(await run(['video', 'check', '/p/ep/episode.json'], bad.io)).toBe(1)
  expect(bad.out()).toBe(
    'Problems: 1. Sentences: 4, scenes: 5\n' +
      '! There is no sentence audio, so the timing check was skipped. Make draft audio with pitter video draft.\n' +
      'x scene 3: text is an unknown field (unknown_field)\n' +
      '! There is no background music (no_bgm)\n',
  )
})

test('preview and draft audio', async () => {
  const f = rig()
  expect(await run(['video', 'frame', '/p/ep/episode.json', '--at', 'n03.end-0.3', '--out', 'f.png'], f.io)).toBe(0)
  expect(f.calls[0]!.body).toEqual({ episode: '/p/ep/episode.json', at: 'n03.end-0.3', out: '/p/krill/src/f.png' })
  expect(f.out()).toBe('Created: /tmp/frame.png\nTime: 12.50 s / 30.0 s (frame 375)\nScene: 3 (chart)\n')
  const d = rig()
  expect(await run(['video', 'draft', '/p/ep/episode.json'], d.io)).toBe(0)
  expect(d.out()).toContain('Draft audio for 4 sentences (8.2 seconds): /p/ep/draft/audio\n')
  const missing = rig()
  expect(await run(['video', 'frame', '/p/ep/episode.json', '--out', 'f.png'], missing.io)).toBe(2)
  expect(missing.calls).toEqual([])
})

test('model: shows the GLB and its parts, and only reports findings about the shape', async () => {
  const m = rig()
  expect(await run(['video', 'model', 'part.sculta', '--out', '../part.glb'], m.io)).toBe(0)
  expect(m.calls).toMatchObject([{ method: 'POST', url: `${BASE}/model` }])
  expect(m.calls[0]!.body).toEqual({ model: '/p/krill/src/part.sculta', out: '/p/krill/part.glb' })
  expect(m.out()).toBe(
    'Created: /p/ep/part.glb\nParts: 2, triangles: 1094\n' +
      '  bracket  60 x 44 x 10 mm  882 triangles\n  bolt  17 x 14.72 x 26 mm  212 triangles\n',
  )
  const parts = ['a<->b', 'a<->c', 'b<->c', 'c<->d', 'd<->e']
  const noted = rig({
    reply: { out: '/o.glb', parts: [], notes: [{ code: 'PART_INTERSECTION', message: 'm', parts }] },
  })
  expect(await run(['video', 'model', '/p/a.sculta'], noted.io)).toBe(0)
  expect(noted.out()).toContain('! PART_INTERSECTION: m (a<->b, a<->c, b<->c and 2 more)\n')
})

test('render: only starts it and gives the command to wait', async () => {
  const r = rig({ reply: { job: { ...running, status: 'queued' } } })
  expect(await run(['video', 'render', '/p/ep/episode.json', '--final', '--out', '/tmp/o.mp4'], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/jobs` }])
  expect(r.calls[0]!.body).toEqual({ kind: 'render', episode: '/p/ep/episode.json', out: '/tmp/o.mp4', final: true })
  expect(r.out()).toBe(
    `Started: ${done.id} (waiting)\nWait until it ends with pitter video wait ${done.id}. Do not start the same episode again.\n`,
  )
})

test('a job started by an agent includes the calling session', async () => {
  const r = rig({ reply: { job: running }, me: 'sess-1' })
  expect(await run(['video', 'render', '/p/ep/episode.json'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ kind: 'render', episode: '/p/ep/episode.json', me: 'sess-1' })
})

test('render --wait: asks in slices until it ends and shows the output files', async () => {
  const r = rig({ replies: [() => ({ job: running }), () => ({ job: running }), () => ({ job: done })] })
  expect(await run(['video', 'render', '/p/ep/episode.json', '--wait'], r.io)).toBe(0)
  expect(r.calls.map((c) => c.url)).toEqual([
    `${BASE}/jobs`,
    `${BASE}/jobs/${done.id}/wait`,
    `${BASE}/jobs/${done.id}/wait`,
  ])
  expect(r.calls[1]!.body).toEqual({ seconds: 50 })
  expect(r.out()).toBe(
    `Job: ${done.id}\nKind: render (review)\nState: done\nEpisode: /p/ep/episode.json\nOutput: /p/ep/out.mp4\n  out.mp4  2.5MB\n  out.srt  1KB\n`,
  )
})

test('wait: exits with 1 when time runs out and says not to start it again', async () => {
  let now = 0
  const r = rig({ reply: { job: running }, now: () => (now += 3000) })
  expect(await run(['video', 'wait', done.id, '--timeout', '5'], r.io)).toBe(1)
  expect(r.calls[0]!.body).toEqual({ seconds: 5 })
  expect(r.out()).toBe(`Timed out: working 25%. Do not start it again. Wait again with pitter video wait ${done.id}.\n`)
})

test('a failed job shows the engine text and exits with 1', async () => {
  const failed = { ...running, status: 'failed', error: { code: 2, message: 'scene 3: unknown field\n\nsecond line' } }
  const r = rig({ reply: { job: failed } })
  expect(await run(['video', 'wait', done.id], r.io)).toBe(1)
  expect(r.out()).toContain('State: failed\n')
  expect(r.out()).toContain('! scene 3: unknown field\n! second line\n')
})

test('split: needs a recording and names the sentences to check', async () => {
  const none = rig()
  expect(await run(['video', 'split', '/p/ep/episode.json'], none.io)).toBe(2)
  const job = { ...done, kind: 'split', out: undefined, outputs: undefined, warning: 'n03 has a low match' }
  const r = rig({ reply: { job } })
  expect(await run(['video', 'split', '/p/ep/episode.json', '--take', 'take.wav', '--wait'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ kind: 'split', episode: '/p/ep/episode.json', take: '/p/krill/src/take.wav' })
  expect(r.out()).toContain('Kind: split recording\n')
  expect(r.out()).toContain('! n03 has a low match\n')
})

test('list, show and cancel', async () => {
  const list = rig()
  expect(await run(['video', 'jobs'], list.io)).toBe(0)
  expect(list.out()).toBe(`${done.id}  done  render  /p/ep/out.mp4\n`)
  const empty = rig({ reply: { jobs: [] } })
  expect(await run(['video', 'jobs'], empty.io)).toBe(0)
  expect(empty.out()).toBe('No video jobs.\n')
  const stop = rig({ reply: { job: running } })
  expect(await run(['video', 'cancel', done.id], stop.io)).toBe(0)
  expect(stop.calls).toMatchObject([{ method: 'POST', url: `${BASE}/jobs/${done.id}/cancel` }])
  expect(stop.out()).toContain(`Canceling: ${done.id}\n`)
  const stopped = rig({ reply: { job: { ...running, status: 'canceled' } } })
  expect(await run(['video', 'cancel', done.id], stopped.io)).toBe(0)
  expect(stopped.out()).toBe(`canceled: ${done.id}\n`)
})

test('incorrect use does not call the server', async () => {
  for (const argv of [
    ['video'],
    ['video', 'nope'],
    ['video', 'show', '../x'],
    ['video', 'render', '/p/ep/episode.json', '--timeout', '5'],
    ['video', 'render', '/p/ep/episode.json', '--wait', '--timeout', '0'],
    ['video', 'check'],
    ['video', 'model'],
  ]) {
    const r = rig()
    expect(await run(argv, r.io), argv.join(' ')).toBe(2)
    expect(r.calls).toEqual([])
  }
})

test('cannot be used from a command installed on another device', async () => {
  const r = rig()
  const file = join(r.dir, 'connection.json')
  writeFileSync(file, '{}')
  r.io.env.PITTER_CONNECTION = file
  expect(await run(['video', 'status'], r.io)).toBe(1)
  expect(r.err()).toBe('The video command only works on the computer that has the Pitter app.\n')
  expect(r.calls).toEqual([])
})
