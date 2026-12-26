import { execFile } from 'node:child_process'
import { existsSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { changeCurrent, readCurrent, writeCurrent } from '../src/install/current.js'
import { cleanup, root as packageRoot, testDir } from './helpers.js'

test('nothing is lost when several processes edit at once', async ({ onTestFinished }) => {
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

test('ignores a lock left by a process that was killed', async ({ onTestFinished }) => {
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

test('leaves no lock when there is nothing to change or an error occurs', async ({ onTestFinished }) => {
  const root = testDir()
  onTestFinished(() => cleanup(root))
  writeCurrent(root, { runtime: 'r', app: 'a' })
  changeCurrent(root, () => undefined)
  expect(() =>
    changeCurrent(root, () => {
      throw new Error('failure')
    }),
  ).toThrow('failure')
  expect(existsSync(join(root, 'current.lock'))).toBe(false)
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})
