import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { readFrameMessage, sceneDocument, type PlaceData, type ScenePayload } from '../src/index.js'
import { Network } from '../src/network.js'
import { Ride } from '../src/ride.js'
import { emptyPlace } from '../src/types.js'
import { World } from '../src/world.js'

const pangyo = JSON.parse(readFileSync(new URL('../places/pangyo.json', import.meta.url), 'utf8')) as PlaceData
const ride = (data: PlaceData) => {
  const world = new World(data)
  return { world, r: new Ride(world, new Network(data), () => []) }
}
const NONE = new Set<string>()

test('시작 자리를 정하지 않으면 건물 밖 길 위에서 시작한다', () => {
  const { world, r } = ride(pangyo)
  r.home()
  expect(world.blocked(r.x, r.z)).toBe(false)
  expect(world.road(r.x, r.z).d).toBeLessThan(0)
})

test('길도 건물도 없는 장면은 떠서 가운데를 본다', () => {
  const { r } = ride(emptyPlace())
  r.home()
  expect(r.drone).toBe(true)
  expect(r.dz).toBeCloseTo(-1)
  r.setAuto(true)
  expect(r.auto).toBe(false)
})

test('W를 누르면 앞으로 가고 건물에 닿으면 멈춘다', () => {
  const data = {
    ...emptyPlace(),
    buildings: [
      {
        type: 'yes',
        ring: [
          [-20, -40],
          [20, -40],
          [20, -20],
          [-20, -20],
        ] as [number, number][],
        holes: [],
        h: 10,
        guessed: false,
      },
    ],
  }
  const { world, r } = ride(data)
  r.home({ x: 0, z: 0, heading: 0 })
  for (let i = 0; i < 600; i++) r.step(1 / 60, new Set(['KeyW']), false)
  expect(r.z).toBeLessThan(-18)
  expect(world.house(r.x, r.z)).toBeNull()
})

test('자동 주행은 길을 따라가며 건물에 들어가지 않는다', () => {
  const { world, r } = ride(pangyo)
  r.home()
  r.setAuto(true)
  let far = 0
  for (let i = 0; i < 60 * 60 && r.auto; i++) {
    const [x, z] = [r.x, r.z]
    r.step(1 / 60, NONE, false)
    far += Math.hypot(r.x - x, r.z - z)
    if (i % 30 === 0) expect(world.house(r.x, r.z)).toBeNull()
  }
  expect(far).toBeGreaterThan(200)
})

test('보던 자리를 옮겨 받으면 같은 곳을 본다', () => {
  const { r } = ride(pangyo)
  const view = { x: 12, y: 60, z: -30, yaw: 1.2, pitch: -0.4, drone: true }
  r.put(view)
  expect(r.view).toEqual(view)
})

test('틀의 메시지는 아는 모양만 읽는다', () => {
  const view = { x: 1, y: 2, z: 3, yaw: 0, pitch: 0, drone: false }
  expect(readFrameMessage({ pitterScene: { kind: 'stats', fps: 60, view } })).toEqual({ kind: 'stats', fps: 60, view })
  for (const bad of [
    null,
    'x',
    {},
    { pitterScene: { kind: 'open' } },
    { pitterScene: { kind: 'stats', fps: NaN, view } },
    { pitterScene: { kind: 'stats', fps: 60, view: { x: 1 } } },
  ])
    expect(readFrameMessage(bad)).toBeUndefined()
  expect(readFrameMessage({ pitterScene: { kind: 'error', message: 'x'.repeat(900) } })).toEqual({
    kind: 'error',
    message: 'x'.repeat(500),
  })
})

test('찍기 문서는 장면의 글로 script를 일찍 닫을 수 없다', () => {
  const payload: ScenePayload = {
    kit: '</script><script>1',
    settings: { title: '</script>' },
    place: null,
    files: {},
    credits: [],
  }
  const html = sceneDocument(payload)
  expect(html.match(/<\/script>/g)).toHaveLength(2)
  const own = /id="payload">(.*?)<\/script>/s.exec(html)![1]
  expect(JSON.parse(own)).toEqual(payload)
})
