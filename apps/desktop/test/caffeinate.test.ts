import { expect, test } from 'vitest'
import { createCaffeinate } from '../src/caffeinate.js'

function rig(saved?: boolean) {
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
  const saves: boolean[] = []
  const c = createCaffeinate({ blocker, load: () => saved, save: (on) => saves.push(on) })
  return { c, log, saves }
}

test('기본은 켜짐이고 잠자기 막기를 한 번 시작한다', () => {
  const { c, log } = rig()
  expect(c.get()).toBe(true)
  expect(log).toEqual(['start prevent-app-suspension'])
})

test('끄면 멈추고 저장한다, 두 번 켜도 한 번만 시작한다', () => {
  const { c, log, saves } = rig()
  expect(c.set(false)).toBe(false)
  expect(log).toEqual(['start prevent-app-suspension', 'stop 1'])
  c.set(true)
  c.set(true)
  expect(log.filter((l) => l.startsWith('start'))).toHaveLength(2)
  expect(saves).toEqual([false, true, true])
})

test('저장값이 꺼짐이면 시작하지 않는다', () => {
  const { c, log } = rig(false)
  expect(c.get()).toBe(false)
  expect(log).toEqual([])
})
