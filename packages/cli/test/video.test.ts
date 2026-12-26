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

test('준비물: 엔진과 ffmpeg가 있어야 0', async () => {
  const ok = rig()
  expect(await run(['video', 'status'], ok.io)).toBe(0)
  expect(ok.out()).toBe('엔진: 있음\nffmpeg: 있음\nwhisper: 있음\nuv: 있음\nsculta: 있음\n')
  const none = rig({ reply: { engine: true, ffmpeg: false, whisper: false, uv: true, sculta: false } })
  expect(await run(['video', 'status'], none.io)).toBe(1)
  expect(none.out()).toContain('! ffmpeg가 없어 영상을 만들 수 없다.')
  expect(none.out()).toContain('! whisper나 uv가 없어 녹음을 나눌 수 없다')
  expect(none.out()).toContain('! sculta나 node가 없어 3D 모델을 만들 수 없다')
  // sculta는 모델을 만들 때만 필요하다.
  const noSculta = rig({ reply: { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: false } })
  expect(await run(['video', 'status'], noSculta.io)).toBe(0)
})

test('필드 목록: 종류를 주소에 넣고 받은 JSON을 낸다', async () => {
  const all = rig()
  expect(await run(['video', 'schema'], all.io)).toBe(0)
  expect(all.calls).toMatchObject([{ method: 'GET', url: `${BASE}/schema` }])
  const one = rig()
  expect(await run(['video', 'schema', 'chart', '--json'], one.io)).toBe(0)
  expect(one.calls[0]!.url).toBe(`${BASE}/schema?kind=chart`)
  expect(one.out()).toBe('{"kinds":["card","chart"]}\n')
})

test('검사: 상대 경로를 부른 폴더 기준으로 풀고, 문제가 있으면 1', async () => {
  const ok = rig()
  expect(await run(['video', 'check', 'ep/episode.json', '--audio', '../a', '--deep'], ok.io)).toBe(0)
  expect(ok.calls[0]!.body).toEqual({ episode: '/p/krill/src/ep/episode.json', audio: '/p/krill/a', deep: true })
  expect(ok.out()).toBe('검사 통과: 문장 4개, 장면 5개, 8.2초\n')
  const bad = rig({
    reply: {
      ok: false,
      lines: 4,
      scenes: 5,
      audio: 'none',
      errors: [{ code: 'unknown_field', scene: 2, message: 'text는 모르는 필드다' }],
      warnings: [{ code: 'no_bgm', message: '배경 음악이 없다' }],
    },
  })
  expect(await run(['video', 'check', '/p/ep/episode.json'], bad.io)).toBe(1)
  expect(bad.out()).toBe(
    '문제 1개: 문장 4개, 장면 5개\n' +
      '! 문장 음성이 없어 시각 검사를 건너뛰었다. pitter video draft 로 임시 음성을 만든다.\n' +
      'x 장면 3: text는 모르는 필드다 (unknown_field)\n' +
      '! 배경 음악이 없다 (no_bgm)\n',
  )
})

test('미리보기와 임시 음성', async () => {
  const f = rig()
  expect(await run(['video', 'frame', '/p/ep/episode.json', '--at', 'n03.end-0.3', '--out', 'f.png'], f.io)).toBe(0)
  expect(f.calls[0]!.body).toEqual({ episode: '/p/ep/episode.json', at: 'n03.end-0.3', out: '/p/krill/src/f.png' })
  expect(f.out()).toBe('만듦: /tmp/frame.png\n시각: 12.50초 / 30.0초 (프레임 375)\n장면: 3 (chart)\n')
  const d = rig()
  expect(await run(['video', 'draft', '/p/ep/episode.json'], d.io)).toBe(0)
  expect(d.out()).toContain('임시 음성 4개(8.2초): /p/ep/draft/audio\n')
  const missing = rig()
  expect(await run(['video', 'frame', '/p/ep/episode.json', '--out', 'f.png'], missing.io)).toBe(2)
  expect(missing.calls).toEqual([])
})

test('모델: 만든 GLB와 부품을 보이고, 형상 지적은 알리기만 한다', async () => {
  const m = rig()
  expect(await run(['video', 'model', 'part.sculta', '--out', '../part.glb'], m.io)).toBe(0)
  expect(m.calls).toMatchObject([{ method: 'POST', url: `${BASE}/model` }])
  expect(m.calls[0]!.body).toEqual({ model: '/p/krill/src/part.sculta', out: '/p/krill/part.glb' })
  expect(m.out()).toBe(
    '만듦: /p/ep/part.glb\n부품 2개, 삼각형 1094개\n' +
      '  bracket  60 x 44 x 10 mm  삼각형 882개\n  bolt  17 x 14.72 x 26 mm  삼각형 212개\n',
  )
  const parts = ['a<->b', 'a<->c', 'b<->c', 'c<->d', 'd<->e']
  const noted = rig({
    reply: { out: '/o.glb', parts: [], notes: [{ code: 'PART_INTERSECTION', message: 'm', parts }] },
  })
  expect(await run(['video', 'model', '/p/a.sculta'], noted.io)).toBe(0)
  expect(noted.out()).toContain('! PART_INTERSECTION: m (a<->b, a<->c, b<->c 외 2건)\n')
})

test('렌더: 시작만 하고 기다리는 명령을 알린다', async () => {
  const r = rig({ reply: { job: { ...running, status: 'queued' } } })
  expect(await run(['video', 'render', '/p/ep/episode.json', '--final', '--out', '/tmp/o.mp4'], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/jobs` }])
  expect(r.calls[0]!.body).toEqual({ kind: 'render', episode: '/p/ep/episode.json', out: '/tmp/o.mp4', final: true })
  expect(r.out()).toBe(
    `시작함: ${done.id} (기다리는 중)\npitter video wait ${done.id} 로 끝날 때까지 기다린다. 같은 회차를 다시 시작하지 않는다.\n`,
  )
})

test('에이전트가 시작한 작업에는 부른 세션을 함께 보낸다', async () => {
  const r = rig({ reply: { job: running }, me: 'sess-1' })
  expect(await run(['video', 'render', '/p/ep/episode.json'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ kind: 'render', episode: '/p/ep/episode.json', me: 'sess-1' })
})

test('렌더 --wait: 끝날 때까지 나눠 묻고 산출물을 보인다', async () => {
  const r = rig({ replies: [() => ({ job: running }), () => ({ job: running }), () => ({ job: done })] })
  expect(await run(['video', 'render', '/p/ep/episode.json', '--wait'], r.io)).toBe(0)
  expect(r.calls.map((c) => c.url)).toEqual([
    `${BASE}/jobs`,
    `${BASE}/jobs/${done.id}/wait`,
    `${BASE}/jobs/${done.id}/wait`,
  ])
  expect(r.calls[1]!.body).toEqual({ seconds: 50 })
  expect(r.out()).toBe(
    `작업: ${done.id}\n종류: 렌더(검토본)\n상태: 끝남\n회차: /p/ep/episode.json\n출력: /p/ep/out.mp4\n  out.mp4  2.5MB\n  out.srt  1KB\n`,
  )
})

test('기다리기: 시간이 지나면 1이고 다시 시작하지 말라고 알린다', async () => {
  let now = 0
  const r = rig({ reply: { job: running }, now: () => (now += 3000) })
  expect(await run(['video', 'wait', done.id, '--timeout', '5'], r.io)).toBe(1)
  expect(r.calls[0]!.body).toEqual({ seconds: 5 })
  expect(r.out()).toBe(`시간 초과: 만드는 중 25%. 다시 시작하지 말고 pitter video wait ${done.id} 로 다시 기다린다.\n`)
})

test('실패한 작업은 엔진 문구를 보이고 1', async () => {
  const failed = { ...running, status: 'failed', error: { code: 2, message: '장면 3: 모르는 필드\n\n둘째 줄' } }
  const r = rig({ reply: { job: failed } })
  expect(await run(['video', 'wait', done.id], r.io)).toBe(1)
  expect(r.out()).toContain('상태: 실패\n')
  expect(r.out()).toContain('! 장면 3: 모르는 필드\n! 둘째 줄\n')
})

test('나누기: 녹음 파일이 필요하고, 확인할 문장을 알린다', async () => {
  const none = rig()
  expect(await run(['video', 'split', '/p/ep/episode.json'], none.io)).toBe(2)
  const job = { ...done, kind: 'split', out: undefined, outputs: undefined, warning: 'n03 일치도가 낮다' }
  const r = rig({ reply: { job } })
  expect(await run(['video', 'split', '/p/ep/episode.json', '--take', 'take.wav', '--wait'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ kind: 'split', episode: '/p/ep/episode.json', take: '/p/krill/src/take.wav' })
  expect(r.out()).toContain('종류: 녹음 나누기\n')
  expect(r.out()).toContain('! n03 일치도가 낮다\n')
})

test('목록, 보기, 취소', async () => {
  const list = rig()
  expect(await run(['video', 'jobs'], list.io)).toBe(0)
  expect(list.out()).toBe(`${done.id}  끝남  render  /p/ep/out.mp4\n`)
  const empty = rig({ reply: { jobs: [] } })
  expect(await run(['video', 'jobs'], empty.io)).toBe(0)
  expect(empty.out()).toBe('영상 작업이 없다.\n')
  const stop = rig({ reply: { job: running } })
  expect(await run(['video', 'cancel', done.id], stop.io)).toBe(0)
  expect(stop.calls).toMatchObject([{ method: 'POST', url: `${BASE}/jobs/${done.id}/cancel` }])
  expect(stop.out()).toContain(`취소하는 중: ${done.id}\n`)
  const stopped = rig({ reply: { job: { ...running, status: 'canceled' } } })
  expect(await run(['video', 'cancel', done.id], stopped.io)).toBe(0)
  expect(stopped.out()).toBe(`취소함: ${done.id}\n`)
})

test('잘못된 사용법은 서버를 부르지 않는다', async () => {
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

test('다른 기기에 설치한 명령에서는 쓸 수 없다', async () => {
  const r = rig()
  const file = join(r.dir, 'connection.json')
  writeFileSync(file, '{}')
  r.io.env.PITTER_CONNECTION = file
  expect(await run(['video', 'status'], r.io)).toBe(1)
  expect(r.err()).toBe('영상 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.\n')
  expect(r.calls).toEqual([])
})
