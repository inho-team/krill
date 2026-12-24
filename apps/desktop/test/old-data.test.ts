import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { copyOldData } from '../src/old-data.js'

function world() {
  const base = mkdtempSync(join(tmpdir(), 'pitter-old-data-'))
  const from = join(base, 'krill')
  const to = join(base, 'Pitter')
  mkdirSync(join(from, 'Local Storage/leveldb'), { recursive: true })
  mkdirSync(join(from, 'daemon-data'))
  mkdirSync(join(from, 'Cache'))
  writeFileSync(join(from, 'krill.db'), '자료', { mode: 0o600 })
  writeFileSync(join(from, 'Local Storage/leveldb/LOG'), '화면 값')
  writeFileSync(join(from, 'cli.json'), '접속')
  symlinkSync('gone', join(from, 'SingletonSocket'))
  return { base, from, to }
}

test('데이터를 복사하고 원본을 둔다. 잠금·접속 정보·캐시·데몬은 빼고, 빈 새 폴더는 바꿔 놓는다', () => {
  const { base, from, to } = world()
  mkdirSync(to)
  expect(copyOldData(from, to)).toBe('copied')
  expect(readdirSync(to).sort()).toEqual(['Local Storage', 'krill.db'])
  expect(readFileSync(join(to, 'Local Storage/leveldb/LOG'), 'utf8')).toBe('화면 값')
  expect(statSync(to).mode & 0o777).toBe(0o700)
  expect(statSync(join(to, 'krill.db')).mode & 0o777).toBe(0o600)
  expect(existsSync(join(from, 'cli.json'))).toBe(true)
  expect(readdirSync(base).sort()).toEqual(['Pitter', 'krill'])
})

test('두 번째부터는 새 폴더를 건드리지 않는다', () => {
  const { from, to } = world()
  copyOldData(from, to)
  writeFileSync(join(to, 'krill.db'), '새 자료')
  expect(copyOldData(from, to)).toBe('none')
  expect(readFileSync(join(to, 'krill.db'), 'utf8')).toBe('새 자료')
})

test('옛 폴더가 없거나 앱 데이터가 없으면 아무것도 하지 않는다', () => {
  const base = mkdtempSync(join(tmpdir(), 'pitter-old-data-'))
  mkdirSync(join(base, 'krill/daemon-data'), { recursive: true })
  expect(copyOldData(join(base, 'krill'), join(base, 'Pitter'))).toBe('none')
  expect(copyOldData(join(base, 'none'), join(base, 'Pitter'))).toBe('none')
  expect(existsSync(join(base, 'Pitter'))).toBe(false)
})

test('도중에 꺼져 남은 폴더가 있으면 처음부터 다시 복사한다', () => {
  const { base, from, to } = world()
  mkdirSync(join(base, 'Pitter.next'))
  writeFileSync(join(base, 'Pitter.next/half'), '')
  expect(copyOldData(from, to)).toBe('copied')
  expect(existsSync(join(to, 'half'))).toBe(false)
})

test.runIf(process.platform === 'darwin')('옛 앱이 켜져 있으면 복사하지 않고, 남은 잠금은 무시한다', async () => {
  const { from, to } = world()
  symlinkSync(`host-${process.pid}`, join(from, 'SingletonLock'))
  // 이 시험의 프로세스(node)는 앱이 아니다: pid를 다시 쓴 다른 프로그램과 같다.
  expect(copyOldData(from, to)).toBe('copied')

  const w = world()
  const app = spawn('/bin/sh', ['-c', 'sleep 30; true'], { argv0: 'Pitter' })
  try {
    symlinkSync(`host-${app.pid}`, join(w.from, 'SingletonLock'))
    await expect.poll(() => copyOldData(w.from, w.to)).toBe('running')
    expect(existsSync(w.to)).toBe(false)
  } finally {
    app.kill()
  }
})
