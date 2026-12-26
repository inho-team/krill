import { existsSync, mkdtempSync, renameSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openStore } from '../src/storage/store.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'krill-store-'))

test('creates pitter.db as 0600 and its folder as 0700', () => {
  const dir = join(tmp(), 'data')
  const store = openStore(dir)
  expect(statSync(join(dir, 'pitter.db')).mode & 0o777).toBe(0o600)
  expect(statSync(dir).mode & 0o777).toBe(0o700)
  store.close()
})

test('saves device connections and reads them again', () => {
  const dir = tmp()
  const store = openStore(dir)
  store.saveHost({
    id: 'h1',
    name: 'remote-mac',
    connection: { endpoint: 'ws://x' },
    pairedAt: '2026-12-19',
    isLocal: false,
  })
  store.close()
  const again = openStore(dir)
  expect(again.listHosts()).toEqual([
    { id: 'h1', name: 'remote-mac', connection: { endpoint: 'ws://x' }, pairedAt: '2026-12-19', isLocal: false },
  ])
  again.deleteHost('h1')
  expect(again.listHosts()).toEqual([])
  again.close()
})

test('takes over the DB and settings from when the name was krill, and leaves the originals', () => {
  const dir = tmp()
  const old = openStore(dir)
  old.setSetting('krill.settings', { a: 1 })
  old.setSetting('krill.schedule.sent', ['x'])
  old.close()
  renameSync(join(dir, 'pitter.db'), join(dir, 'krill.db'))

  const store = openStore(dir)
  expect(store.getSetting('pitter.settings', null)).toEqual({ a: 1 })
  expect(store.getSetting('pitter.schedule.sent', null)).toEqual(['x'])
  expect(store.getSetting('krill.settings', null)).toBeNull()
  store.setSetting('pitter.settings', { a: 2 })
  store.close()
  expect(existsSync(join(dir, 'krill.db'))).toBe(true)

  // Opening again does not go back to the old DB.
  const again = openStore(dir)
  expect(again.getSetting('pitter.settings', null)).toEqual({ a: 2 })
  again.close()
})

test('records made in the same millisecond are given in the order they were put in', () => {
  const store = openStore(tmp())
  const mark = (id: string, act: 'stop' | 'close', done = false) =>
    store.sessionMarks.save(id, { id, hostId: 'h', sessionId: 's', act, done, by: 'me', at: 1 }, 1)
  mark('b', 'stop')
  mark('a', 'close')
  mark('b', 'stop', true)
  expect(store.sessionMarks.list().map((m) => [m.act, m.done])).toEqual([
    ['stop', true],
    ['close', false],
  ])
  store.close()
})
