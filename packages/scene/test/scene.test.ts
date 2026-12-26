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

test('without a set starting position, starts on a road outside buildings', () => {
  const { world, r } = ride(pangyo)
  r.home()
  expect(world.blocked(r.x, r.z)).toBe(false)
  expect(world.road(r.x, r.z).d).toBeLessThan(0)
})

test('a scene without roads or buildings floats and looks at the center', () => {
  const { r } = ride(emptyPlace())
  r.home()
  expect(r.drone).toBe(true)
  expect(r.dz).toBeCloseTo(-1)
  r.setAuto(true)
  expect(r.auto).toBe(false)
})

test('W moves forward and stops at a building', () => {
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

test('auto ride follows the road and does not enter buildings', () => {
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

test('looks at the same place after receiving a carried-over view', () => {
  const { r } = ride(pangyo)
  const view = { x: 12, y: 60, z: -30, yaw: 1.2, pitch: -0.4, drone: true }
  r.put(view)
  expect(r.view).toEqual(view)
})

test('reads only messages of known shapes from the frame', () => {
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

test('text in the scene cannot close the script early in a capture document', () => {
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
