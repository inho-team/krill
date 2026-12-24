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

test('기본은 켜짐이고 잠자기 막기를 한 번 시작한다', () => {
  const { c, log } = rig()
  expect(c.get()).toEqual({ mode: 'on', screen: false, active: true })
  expect(log).toEqual(['start prevent-app-suspension'])
})

test('끄면 멈추고 저장한다, 두 번 켜도 한 번만 시작한다', () => {
  const { c, log, saves } = rig()
  expect(c.set({ mode: 'off', screen: false }).active).toBe(false)
  expect(log).toEqual(['start prevent-app-suspension', 'stop 1'])
  c.set({ mode: 'on', screen: false })
  c.set({ mode: 'on', screen: false })
  expect(log.filter((l) => l.startsWith('start'))).toHaveLength(2)
  expect(saves.map((s) => s.mode)).toEqual(['off', 'on', 'on'])
})

test('예전에 저장한 켜짐·꺼짐을 이어받고, 모르는 값은 기본값으로 둔다', () => {
  expect(rig({ on: false }).log).toEqual([])
  expect(rig({ on: true }).c.get().mode).toBe('on')
  expect(rig({ mode: 'never' }).c.get().mode).toBe('on')
  expect(readAwake('on')).toBeUndefined()
})

test('에이전트가 일하는 동안만 막는다', () => {
  const { c, log } = rig({ mode: 'agents', screen: false })
  expect(c.get().active).toBe(false)
  c.working(2)
  c.working(1)
  expect(c.get().active).toBe(true)
  c.working(0)
  expect(c.get().active).toBe(false)
  expect(log).toEqual(['start prevent-app-suspension', 'stop 1'])
})

test('화면 켜 두기를 바꾸면 막는 종류를 갈아 끼운다', () => {
  const { c, log } = rig()
  c.set({ mode: 'on', screen: true })
  expect(log).toEqual(['start prevent-app-suspension', 'stop 1', 'start prevent-display-sleep'])
  expect(c.get()).toEqual({ mode: 'on', screen: true, active: true })
})
