import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openStore } from '../src/store.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'krill-store-'))

test('krill.db를 0600으로, 폴더를 0700으로 만든다', () => {
  const dir = join(tmp(), 'data')
  const store = openStore(dir)
  expect(statSync(join(dir, 'krill.db')).mode & 0o777).toBe(0o600)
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
