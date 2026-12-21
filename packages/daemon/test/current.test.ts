import { execFile } from 'node:child_process'
import { existsSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { changeCurrent, readCurrent, writeCurrent } from '../src/install/current.js'
import { cleanup, root as packageRoot, testDir } from './helpers.js'

test('여러 프로세스가 함께 고쳐도 하나도 잃지 않는다', async ({ onTestFinished }) => {
  const root = testDir()
  onTestFinished(() => cleanup(root))
  writeCurrent(root, { runtime: 'r', app: '0' })
  const code = `
    import { changeCurrent } from ${JSON.stringify(pathToFileURL(join(packageRoot, 'src/install/current.ts')).href)}
    for (let i = 0; i < 50; i++) changeCurrent(process.argv[1], (now) => ({ ...now, app: String(Number(now.app) + 1) }))`
  const run = () => promisify(execFile)(process.execPath, ['--input-type=module', '-e', code, root])
  await Promise.all([run(), run(), run(), run()])
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: '200' })
  expect(existsSync(join(root, 'current.lock'))).toBe(false)
})

test('강제로 끝난 프로세스가 남긴 잠금은 무시한다', async ({ onTestFinished }) => {
  const root = testDir()
  onTestFinished(() => cleanup(root))
  writeCurrent(root, { runtime: 'r', app: 'a' })
  writeFileSync(join(root, 'current.lock'), '')
  const old = Date.now() / 1000 - 60
  utimesSync(join(root, 'current.lock'), old, old)
  const from = Date.now()
  changeCurrent(root, (now) => ({ ...now!, app: 'b' }))
  expect(Date.now() - from).toBeLessThan(1000)
  expect(readCurrent(root)?.app).toBe('b')
})

test('고칠 것이 없거나 오류가 나도 잠금을 남기지 않는다', async ({ onTestFinished }) => {
  const root = testDir()
  onTestFinished(() => cleanup(root))
  writeCurrent(root, { runtime: 'r', app: 'a' })
  changeCurrent(root, () => undefined)
  expect(() =>
    changeCurrent(root, () => {
      throw new Error('오류')
    }),
  ).toThrow('오류')
  expect(existsSync(join(root, 'current.lock'))).toBe(false)
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})
