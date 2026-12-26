import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCENE_KEEP_VERSIONS, type CliBrowserAct, type CliBrowserResult, type SceneFiles } from '@pitter/protocol'
import { ActionError } from '@pitter/browser'
import { emptyPlace } from '@pitter/scene'
import { Hono } from 'hono'
import { expect, onTestFinished, test, vi } from 'vitest'
import { mountSceneCliRoutes, mountSceneRoutes } from '../src/scenes/scene-routes.js'
import { SceneShots, viewOf } from '../src/scenes/scene-shot.js'
import { SceneService } from '../src/scenes/scenes.js'
import { tempStore } from './temp-store.js'

const b64 = (s: string) => Buffer.from(s).toString('base64')
const folder = (over: object = {}, files: Record<string, string> = {}): SceneFiles => ({
  'scene.json': b64(JSON.stringify({ kit: 1, name: 'snow', title: '눈', place: { id: 'pangyo' }, ...over })),
  ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)])),
})

function setup(kit = true) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-scene-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const kitDir = join(dir, 'kit')
  mkdirSync(join(kitDir, 'places'), { recursive: true })
  if (kit) writeFileSync(join(kitDir, 'kit.js'), 'export const kit = 1')
  writeFileSync(join(kitDir, 'places', 'pangyo.json'), JSON.stringify({ ...emptyPlace(), name: '판교' }))
  const store = tempStore()
  let clock = 100
  const make = () => new SceneService({ store, dir: join(dir, 'scenes'), kitDir, log: () => {}, now: () => clock++ })
  return { dir: join(dir, 'scenes'), store, scenes: make(), make }
}

test('같은 이름으로 올리면 새 판이 되고, 같은 내용이면 판을 늘리지 않는다', () => {
  const t = setup()
  const told = vi.fn()
  t.scenes.on('scenes', told)
  expect(t.scenes.save(folder())).toMatchObject({ n: 1, same: false })
  expect(t.scenes.save(folder())).toMatchObject({ n: 1, same: true })
  expect(t.scenes.save(folder({}, { 'main.js': 'export default () => {}', 'lib/a.js': '1' }))).toMatchObject({ n: 2 })
  expect(told).toHaveBeenCalledTimes(2)
  expect(Object.keys(t.scenes.source('snow').files).sort()).toEqual(['lib/a.js', 'main.js', 'scene.json'])
  expect(Object.keys(t.scenes.source('snow', 1).files)).toEqual(['scene.json'])
  // 다시 켜도 그대로다.
  expect(t.make().source('snow').n).toBe(2)
})

test('오래된 판은 파일까지 지우고 번호는 이어 간다', () => {
  const t = setup()
  for (let i = 1; i <= SCENE_KEEP_VERSIONS + 2; i++) t.scenes.save(folder({ title: `눈 ${i}` }))
  const nums = t.scenes.list()[0]!.versions.map((v) => v.n)
  expect(nums).toEqual(Array.from({ length: SCENE_KEEP_VERSIONS }, (_, i) => i + 3))
  expect(
    readdirSync(join(t.dir, 'snow'))
      .map(Number)
      .sort((a, b) => a - b),
  ).toEqual(nums)
  expect(() => t.scenes.source('snow', 1)).toThrow('1판이 없다')
})

test('저장에 실패하면 앞 판이 그대로고 쓰던 파일을 남기지 않는다', () => {
  const t = setup()
  t.scenes.save(folder())
  vi.spyOn(t.store.scenes, 'save').mockImplementationOnce(() => {
    throw new Error('쓰기 실패')
  })
  expect(() => t.scenes.save(folder({ title: '다른 눈' }))).toThrow('쓰기 실패')
  expect(t.scenes.load('snow')).toMatchObject({ n: 1, settings: { title: '눈' } })
  expect(readdirSync(t.dir)).toEqual(['snow'])
  expect(readdirSync(join(t.dir, 'snow'))).toEqual(['1'])
  expect(t.scenes.save(folder({ title: '다른 눈' }))).toMatchObject({ n: 2 })
})

test('규칙에 어긋난 폴더와 모르는 장소를 거절한다', () => {
  const t = setup()
  const no = (files: SceneFiles, why: string) => expect(() => t.scenes.save(files)).toThrow(why)
  no({}, 'scene.json is missing')
  no(folder({ name: '../x' }), 'name')
  no(folder({ weather: 'rain' }), 'unknown fields: weather')
  no(folder({ kit: 2 }), 'kit')
  no(folder({ place: { id: 'mars' } }), '쓸 수 있는 장소: pangyo')
  no(folder({}, { '../main.js': '' }), 'Path not allowed')
  no(folder({}, { 'run.sh': '' }), 'File type not allowed')
  no(folder({}, { 'main.js': '', 'Main.js': '' }), 'differ only in case')
  no(folder({}, { 'main.js': `const k = 'ghp_${'a'.repeat(36)}'` }), 'token or key')
  no({ ...folder(), 'a.png': 'A'.repeat(28 * 1024 * 1024) }, '20MB')
  no(folder({}, Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`f${i}.json`, '{}']))), 'More than 64 files')
  expect(existsSync(t.dir)).toBe(false)
})

test('화면은 읽고 지우기만 하고, 명령은 올리고 받기만 한다', async () => {
  const t = setup()
  const [web, cli] = [new Hono(), new Hono()]
  mountSceneRoutes(web, t.scenes)
  mountSceneCliRoutes(cli, { service: t.scenes, shots: {} as never })
  const post = (body: unknown) => cli.request('/scenes', { method: 'POST', body: JSON.stringify(body) })
  expect((await post({ files: { 'scene.json': '한글' } })).status).toBe(400)
  expect(
    await (await post({ files: folder({ credits: ['나무: 누구'], place: { id: 'pangyo', start: [1, 2] } }) })).json(),
  ).toMatchObject({ n: 1 })
  expect(await (await web.request('/api/v1/scenes/snow/source')).json()).toMatchObject({
    n: 1,
    settings: { title: '눈', start: { x: 1, z: 2, heading: 0 } },
    place: { name: '판교' },
    credits: ['지도 © OpenStreetMap 기여자', '나무: 누구'],
  })
  expect((await web.request('/api/v1/scenes/snow/source?n=9')).status).toBe(404)
  expect((await web.request('/api/v1/scenes/snow/source?n=x')).status).toBe(400)
  expect((await web.request('/api/v1/scenes/..%2Fkit/source')).status).toBe(404)
  expect((await cli.request('/scenes/snow', { method: 'DELETE' })).status).toBe(404)
  expect((await web.request('/api/v1/scenes', { method: 'POST' })).status).toBe(404)
  expect(await (await web.request('/api/v1/scenes/snow', { method: 'DELETE' })).json()).toEqual({
    available: true,
    scenes: [],
  })
  expect(existsSync(join(t.dir, 'snow'))).toBe(false)
  expect(t.make().list()).toEqual([])
})

test('키트가 없는 앱은 쓸 수 없다고 알린다', () => {
  const t = setup(false)
  expect(t.scenes.snapshot().available).toBe(false)
  expect(() => t.scenes.kit()).toThrow('키트가 없다')
  expect(() => t.scenes.save(folder())).toThrow('키트가 없다')
})

/** 문서를 실제로 받아 보는 가짜 브라우저 공간. */
function fakeAgents(state: object, waits = true) {
  const seen = { html: '', csp: '', again: 0, closed: [] as string[], url: '' }
  const act = async (_run: string, a: CliBrowserAct): Promise<CliBrowserResult> => {
    let value: unknown
    if ('open' in a) {
      const r = await fetch(a.open)
      Object.assign(seen, { url: a.open, html: await r.text(), csp: r.headers.get('content-security-policy') })
      seen.again = (await fetch(a.open)).status
    } else if ('action' in a) {
      if (a.action.do === 'waitForSelector') {
        expect(a.action.target).toMatch(/^loc=css:/)
        if (!waits) throw new ActionError('timeout', '시간 초과')
      }
      if (a.action.do === 'evaluate') value = state
      if (a.action.do === 'screenshot') value = 'cG5n'
    }
    return { page: 'p1', receipt: { value }, space: {} as never }
  }
  const agents = {
    create: () => ({ id: 's1' }) as never,
    start: () => ({ id: 'run', spaceId: 's1', end: () => {} }),
    act,
    finish: async (id: string) => void seen.closed.push(id),
  }
  return { agents, seen }
}

test('찍기: 가둔 문서를 한 번만 내주고, 끝나면 공간과 포트를 닫는다', async () => {
  const t = setup()
  t.scenes.save(folder())
  const { agents, seen } = fakeAgents({ scene: 'ready', error: '', fps: '59.8' })
  const r = await new SceneShots(t.scenes, agents).take('snow', { view: { x: 1, z: 2, heading: 90, height: 50 } })
  expect(r).toEqual({ n: 1, png: 'cG5n', ready: true, fps: 59.8, error: null })
  expect(seen.csp).toMatch(/default-src 'none'.*; sandbox allow-scripts$/)
  expect(seen.html).toContain('"shot":true')
  expect(seen.again).toBe(404)
  expect(seen.closed).toEqual(['s1'])
  await expect(fetch(seen.url)).rejects.toThrow()
})

test('찍기: 장면의 오류와 멈춘 장면을 알리고, 실패해도 공간을 닫는다', async () => {
  const t = setup()
  t.scenes.save(folder())
  const bad = fakeAgents({ scene: 'error', error: 'x is not defined', fps: '' })
  expect(await new SceneShots(t.scenes, bad.agents).take('snow', {})).toMatchObject({
    ready: false,
    fps: null,
    error: 'x is not defined',
  })
  const stuck = fakeAgents({ scene: '', error: '', fps: '' }, false)
  expect((await new SceneShots(t.scenes, stuck.agents, 1000).take('snow', {})).error).toContain('1초 안에')
  const dead = fakeAgents({})
  dead.agents.act = async () => {
    throw new Error('창이 닫혔다')
  }
  await expect(new SceneShots(t.scenes, dead.agents).take('snow', {})).rejects.toThrow('창이 닫혔다')
  expect(dead.seen.closed).toEqual(['s1'])
})

test('동쪽을 90도로 읽는다', () => {
  const v = viewOf({ x: 0, z: 0, heading: 90 })
  expect(-Math.sin(v.yaw)).toBeCloseTo(1)
  expect(v.drone).toBe(false)
  expect(viewOf({ x: 0, z: 0, heading: 0, height: 80 })).toMatchObject({ y: 80, drone: true })
})
