import { expect, test } from 'vitest'
import { createCaffeinate, readAwake, type AwakeSetting } from '../src/caffeinate.js'

function rig(saved?: unknown) {
  const log: string[] = []
  let next = 1
  const live = new Set<number>()
  const blocker = {
    start: (type: string) => {
      log.push(`start ${type}`)
      live.add(next)
      return next++
    },
    stop: (id: number) => {
      log.push(`stop ${id}`)
      live.delete(id)
    },
    isStarted: (id: number) => live.has(id),
  }
  const saves: AwakeSetting[] = []
  const c = createCaffeinate({ blocker, load: () => saved, save: (s) => saves.push(s) })
  return { c, log, saves }
}

test('is on by default and starts preventing sleep once', () => {
  const { c, log } = rig()
  expect(c.get()).toEqual({ mode: 'on', screen: false, active: true })
  expect(log).toEqual(['start prevent-app-suspension'])
})

test('turning it off stops and saves, and turning it on twice starts only once', () => {
  const { c, log, saves } = rig()
  expect(c.set({ mode: 'off', screen: false }).active).toBe(false)
  expect(log).toEqual(['start prevent-app-suspension', 'stop 1'])
  c.set({ mode: 'on', screen: false })
  c.set({ mode: 'on', screen: false })
  expect(log.filter((l) => l.startsWith('start'))).toHaveLength(2)
  expect(saves.map((s) => s.mode)).toEqual(['off', 'on', 'on'])
})

test('carries over the old saved on/off value and uses the default for unknown values', () => {
  expect(rig({ on: false }).log).toEqual([])
  expect(rig({ on: true }).c.get().mode).toBe('on')
  expect(rig({ mode: 'never' }).c.get().mode).toBe('on')
  expect(readAwake('on')).toBeUndefined()
})

test('prevents sleep only while an agent is working', () => {
  const { c, log } = rig({ mode: 'agents', screen: false })
  expect(c.get().active).toBe(false)
  c.working(2)
  c.working(1)
  expect(c.get().active).toBe(true)
  c.working(0)
  expect(c.get().active).toBe(false)
  expect(log).toEqual(['start prevent-app-suspension', 'stop 1'])
})

test('changing keep screen on swaps the kind of blocker', () => {
  const { c, log } = rig()
  c.set({ mode: 'on', screen: true })
  expect(log).toEqual(['start prevent-app-suspension', 'stop 1', 'start prevent-display-sleep'])
  expect(c.get()).toEqual({ mode: 'on', screen: true, active: true })
})
