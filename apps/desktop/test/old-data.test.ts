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
  writeFileSync(join(from, 'krill.db'), 'data', { mode: 0o600 })
  writeFileSync(join(from, 'Local Storage/leveldb/LOG'), 'screen value')
  writeFileSync(join(from, 'cli.json'), 'connection')
  symlinkSync('gone', join(from, 'SingletonSocket'))
  return { base, from, to }
}

test('copies data and keeps the original, without locks, connection info, caches and daemons', () => {
  const { base, from, to } = world()
  mkdirSync(to)
  expect(copyOldData(from, to)).toBe('copied')
  expect(readdirSync(to).sort()).toEqual(['Local Storage', 'krill.db'])
  expect(readFileSync(join(to, 'Local Storage/leveldb/LOG'), 'utf8')).toBe('screen value')
  expect(statSync(to).mode & 0o777).toBe(0o700)
  expect(statSync(join(to, 'krill.db')).mode & 0o777).toBe(0o600)
  expect(existsSync(join(from, 'cli.json'))).toBe(true)
  expect(readdirSync(base).sort()).toEqual(['Pitter', 'krill'])
})

test('leaves the new folder alone from the second time on', () => {
  const { from, to } = world()
  copyOldData(from, to)
  writeFileSync(join(to, 'krill.db'), 'new data')
  expect(copyOldData(from, to)).toBe('none')
  expect(readFileSync(join(to, 'krill.db'), 'utf8')).toBe('new data')
})

test('does nothing without an old folder or app data', () => {
  const base = mkdtempSync(join(tmpdir(), 'pitter-old-data-'))
  mkdirSync(join(base, 'krill/daemon-data'), { recursive: true })
  expect(copyOldData(join(base, 'krill'), join(base, 'Pitter'))).toBe('none')
  expect(copyOldData(join(base, 'none'), join(base, 'Pitter'))).toBe('none')
  expect(existsSync(join(base, 'Pitter'))).toBe(false)
})

test('copies from the start again if an interrupted copy left a folder', () => {
  const { base, from, to } = world()
  mkdirSync(join(base, 'Pitter.next'))
  writeFileSync(join(base, 'Pitter.next/half'), '')
  expect(copyOldData(from, to)).toBe('copied')
  expect(existsSync(join(to, 'half'))).toBe(false)
})

test.runIf(process.platform === 'darwin')('does not copy while the old app runs, ignoring stale locks', async () => {
  const { from, to } = world()
  symlinkSync(`host-${process.pid}`, join(from, 'SingletonLock'))
  // This test's process (node) is not the app, the same as another program that reused the pid.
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
