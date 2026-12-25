import { existsSync, mkdtempSync, renameSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openStore } from '../src/storage/store.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'krill-store-'))

test('pitter.db를 0600으로, 폴더를 0700으로 만든다', () => {
  const dir = join(tmp(), 'data')
  const store = openStore(dir)
  expect(statSync(join(dir, 'pitter.db')).mode & 0o777).toBe(0o600)
  expect(statSync(dir).mode & 0o777).toBe(0o700)
  store.close()
})

test('기기 연결 정보를 저장하고 다시 읽는다', () => {
  const dir = tmp()
  const store = openStore(dir)
  store.saveHost({
    id: 'h1',
    name: '맥미니',
    connection: { endpoint: 'ws://x' },
    pairedAt: '2026-12-19',
    isLocal: false,
  })
  store.close()
  const again = openStore(dir)
  expect(again.listHosts()).toEqual([
    { id: 'h1', name: '맥미니', connection: { endpoint: 'ws://x' }, pairedAt: '2026-12-19', isLocal: false },
  ])
  again.deleteHost('h1')
  expect(again.listHosts()).toEqual([])
  again.close()
})

test('이름이 krill일 때의 DB와 설정을 이어받고 원본은 둔다', () => {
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

  // 다시 열어도 옛 DB로 되돌아가지 않는다.
  const again = openStore(dir)
  expect(again.getSetting('pitter.settings', null)).toEqual({ a: 2 })
  again.close()
})

test('같은 밀리초에 생긴 기록은 넣은 순서대로 준다', () => {
  const store = openStore(tmp())
  const mark = (id: string, act: 'stop' | 'close', done = false) =>
    store.sessionMarks.save(id, { id, hostId: 'h', sessionId: 's', act, done, by: '나', at: 1 }, 1)
  mark('b', 'stop')
  mark('a', 'close')
  mark('b', 'stop', true)
  expect(store.sessionMarks.list().map((m) => [m.act, m.done])).toEqual([
    ['stop', true],
    ['close', false],
  ])
  store.close()
})
