import { expect, test } from 'vitest'
import { newGroupId } from '../src/api/group-tools.js'
import { savedGroups } from '../src/api/saved-groups.js'
import type { PitterState } from '../src/api/store.js'

const KEY = 'pitter.tabs.groups.v1'
const memory = (saved: unknown) => {
  const all = new Map([[KEY, JSON.stringify(saved)]])
  const storage = {
    getItem: (k: string) => all.get(k) ?? null,
    setItem: (k: string, v: string) => void all.set(k, v),
    removeItem: (k: string) => void all.delete(k),
  } as Storage
  return { storage, read: () => JSON.parse(all.get(KEY) ?? 'null') as unknown }
}
const term = (id: string, hostId: string) => ({ id, kind: 'terminal', panes: [{ hostId, terminalId: id }] })
const state = (o: object) => ({ browserPages: {}, ...o }) as unknown as PitterState
const layout = { direction: 'right', ratio: 0.3, first: 'main', second: 'g2' }
const saved = { layout, of: { 't|h1|a': 'main', 't|off|b': 'g2', 't|h1|dead': 'g2' }, shown: ['t|h1|a', 't|off|b'] }
const hosts = [
  { id: 'h1', state: 'connected' },
  { id: 'off', state: 'disconnected' },
]
const one = { layout: 'main', of: { a: 'main' }, shown: { main: 'a' }, focused: 'main' }

test('saving keeps groups that held tabs of a device that is off', () => {
  const m = memory(saved)
  const places = savedGroups(m.storage)
  const now = state({ tabs: [term('a', 'h1')], hosts, groups: one })
  places.arrived(now)
  places.save(now)
  // Does not keep places of tabs that disappeared from a device that is on.
  expect(m.read()).toEqual({ layout, of: { 't|h1|a': 'main', 't|off|b': 'g2' }, shown: ['t|h1|a', 't|off|b'] })
})

test('if split anew meanwhile, keeps groups that have not returned by adding them on the right', () => {
  const m = memory(saved)
  const places = savedGroups(m.storage)
  const split = { direction: 'down', ratio: 0.5, first: 'main', second: 'g3' }
  const now = state({
    tabs: [term('a', 'h1'), term('c', 'h1')],
    hosts,
    groups: { layout: split, of: { a: 'main', c: 'g3' }, shown: { main: 'a', g3: 'c' }, focused: 'g3' },
  })
  places.arrived(now)
  places.save(now)
  expect(m.read()).toMatchObject({
    layout: { direction: 'right', ratio: 0.5, first: split, second: 'g2' },
    of: { 't|h1|a': 'main', 't|h1|c': 'g3', 't|off|b': 'g2' },
  })
})

test('names of new groups do not clash after a restart', () => {
  expect(new Set(Array.from({ length: 100 }, newGroupId)).size).toBe(100)
  expect(newGroupId()).not.toMatch(/^group-\d+$/)
})
