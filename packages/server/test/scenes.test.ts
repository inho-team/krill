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
  'scene.json': b64(JSON.stringify({ kit: 1, name: 'snow', title: 'Snow', place: { id: 'pangyo' }, ...over })),
  ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)])),
})

function setup(kit = true) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-scene-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const kitDir = join(dir, 'kit')
  mkdirSync(join(kitDir, 'places'), { recursive: true })
  if (kit) writeFileSync(join(kitDir, 'kit.js'), 'export const kit = 1')
  writeFileSync(join(kitDir, 'places', 'pangyo.json'), JSON.stringify({ ...emptyPlace(), name: 'Pangyo' }))
  const store = tempStore()
  let clock = 100
  const make = () => new SceneService({ store, dir: join(dir, 'scenes'), kitDir, log: () => {}, now: () => clock++ })
  return { dir: join(dir, 'scenes'), store, scenes: make(), make }
}

test('uploading under the same name makes a new version, and the same content does not add one', () => {
  const t = setup()
  const told = vi.fn()
  t.scenes.on('scenes', told)
  expect(t.scenes.save(folder())).toMatchObject({ n: 1, same: false })
  expect(t.scenes.save(folder())).toMatchObject({ n: 1, same: true })
  expect(t.scenes.save(folder({}, { 'main.js': 'export default () => {}', 'lib/a.js': '1' }))).toMatchObject({ n: 2 })
  expect(told).toHaveBeenCalledTimes(2)
  expect(Object.keys(t.scenes.source('snow').files).sort()).toEqual(['lib/a.js', 'main.js', 'scene.json'])
  expect(Object.keys(t.scenes.source('snow', 1).files)).toEqual(['scene.json'])
  // The same after a restart.
  expect(t.make().source('snow').n).toBe(2)
})

test('old versions are deleted along with their files, and the numbers go on', () => {
  const t = setup()
  for (let i = 1; i <= SCENE_KEEP_VERSIONS + 2; i++) t.scenes.save(folder({ title: `Snow ${i}` }))
  const nums = t.scenes.list()[0]!.versions.map((v) => v.n)
  expect(nums).toEqual(Array.from({ length: SCENE_KEEP_VERSIONS }, (_, i) => i + 3))
  expect(
    readdirSync(join(t.dir, 'snow'))
      .map(Number)
      .sort((a, b) => a - b),
  ).toEqual(nums)
  expect(() => t.scenes.source('snow', 1)).toThrow('has no version 1')
})

test('when saving fails the earlier version stays and no half-written file is left', () => {
  const t = setup()
  t.scenes.save(folder())
  vi.spyOn(t.store.scenes, 'save').mockImplementationOnce(() => {
    throw new Error('write failed')
  })
  expect(() => t.scenes.save(folder({ title: 'Another snow' }))).toThrow('write failed')
  expect(t.scenes.load('snow')).toMatchObject({ n: 1, settings: { title: 'Snow' } })
  expect(readdirSync(t.dir)).toEqual(['snow'])
  expect(readdirSync(join(t.dir, 'snow'))).toEqual(['1'])
  expect(t.scenes.save(folder({ title: 'Another snow' }))).toMatchObject({ n: 2 })
})

test('refuses a folder that breaks the rules and an unknown place', () => {
  const t = setup()
  const no = (files: SceneFiles, why: string) => expect(() => t.scenes.save(files)).toThrow(why)
  no({}, 'scene.json is missing')
  no(folder({ name: '../x' }), 'name')
  no(folder({ weather: 'rain' }), 'unknown fields: weather')
  no(folder({ kit: 2 }), 'kit')
  no(folder({ place: { id: 'mars' } }), 'Places available now: pangyo')
  no(folder({}, { '../main.js': '' }), 'Path not allowed')
  no(folder({}, { 'run.sh': '' }), 'File type not allowed')
  no(folder({}, { 'main.js': '', 'Main.js': '' }), 'differ only in case')
  no(folder({}, { 'main.js': `const k = 'ghp_${'a'.repeat(36)}'` }), 'token or key')
  no({ ...folder(), 'a.png': 'A'.repeat(28 * 1024 * 1024) }, '20MB')
  no(folder({}, Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`f${i}.json`, '{}']))), 'More than 64 files')
  expect(existsSync(t.dir)).toBe(false)
})

test('a screen only reads and deletes, and a command only uploads and fetches', async () => {
  const t = setup()
  const [web, cli] = [new Hono(), new Hono()]
  mountSceneRoutes(web, t.scenes)
  mountSceneCliRoutes(cli, { service: t.scenes, shots: {} as never })
  const post = (body: unknown) => cli.request('/scenes', { method: 'POST', body: JSON.stringify(body) })
  expect((await post({ files: { 'scene.json': 'not base64!' } })).status).toBe(400)
  expect(
    await (
      await post({ files: folder({ credits: ['Trees: someone'], place: { id: 'pangyo', start: [1, 2] } }) })
    ).json(),
  ).toMatchObject({ n: 1 })
  expect(await (await web.request('/api/v1/scenes/snow/source')).json()).toMatchObject({
    n: 1,
    settings: { title: 'Snow', start: { x: 1, z: 2, heading: 0 } },
    place: { name: 'Pangyo' },
    credits: ['Map © OpenStreetMap contributors', 'Trees: someone'],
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

test('an app without the kit says it is unavailable', () => {
  const t = setup(false)
  expect(t.scenes.snapshot().available).toBe(false)
  expect(() => t.scenes.kit()).toThrow('no 3D scene kit')
  expect(() => t.scenes.save(folder())).toThrow('no 3D scene kit')
})

/** A fake browser space that really fetches the document. */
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
        if (!waits) throw new ActionError('timeout', 'timed out')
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

test('shot: gives the confined document only once, and closes the space and the port when done', async () => {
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

test('shot: tells about an error in the scene and a stuck scene, and closes the space even on failure', async () => {
  const t = setup()
  t.scenes.save(folder())
  const bad = fakeAgents({ scene: 'error', error: 'x is not defined', fps: '' })
  expect(await new SceneShots(t.scenes, bad.agents).take('snow', {})).toMatchObject({
    ready: false,
    fps: null,
    error: 'x is not defined',
  })
  const stuck = fakeAgents({ scene: '', error: '', fps: '' }, false)
  expect((await new SceneShots(t.scenes, stuck.agents, 1000).take('snow', {})).error).toContain('within 1 seconds')
  const dead = fakeAgents({})
  dead.agents.act = async () => {
    throw new Error('the window was closed')
  }
  await expect(new SceneShots(t.scenes, dead.agents).take('snow', {})).rejects.toThrow('the window was closed')
  expect(dead.seen.closed).toEqual(['s1'])
})

test('reads east as 90 degrees', () => {
  const v = viewOf({ x: 0, z: 0, heading: 90 })
  expect(-Math.sin(v.yaw)).toBeCloseTo(1)
  expect(v.drone).toBe(false)
  expect(viewOf({ x: 0, z: 0, heading: 0, height: 80 })).toMatchObject({ y: 80, drone: true })
})
