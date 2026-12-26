import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'vitest'

const launcher = fileURLToPath(new URL('../cli/pitter', import.meta.url))
let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** Makes a fake app at a path with spaces and runs it through two relative links in another folder. */
function fakeApp(exitCode: number) {
  root = mkdtempSync(join(tmpdir(), 'krill-launcher-'))
  const contents = join(root, 'My Apps/Pitter.app/Contents')
  mkdirSync(join(contents, 'Resources/node'), { recursive: true })
  mkdirSync(join(contents, 'Resources/cli'), { recursive: true })
  mkdirSync(join(root, 'bin'))
  copyFileSync(launcher, join(contents, 'Resources/cli/krill'))
  chmodSync(join(contents, 'Resources/cli/krill'), 0o755)
  const node = join(contents, 'Resources/node/node')
  writeFileSync(
    node,
    `#!/bin/sh\necho "nodeOptions=\${NODE_OPTIONS-unset}"\necho "proxy=\${NODE_USE_ENV_PROXY-unset}"\nfor a in "$@"; do echo "arg=$a"; done\nexit ${exitCode}\n`,
  )
  chmodSync(node, 0o755)
  symlinkSync('../My Apps/Pitter.app/Contents/Resources/cli/krill', join(root, 'bin/krill-real'))
  symlinkSync('krill-real', join(root, 'bin/krill'))
  return join(root, 'bin/krill')
}

test('runs with the Node in the app through links and paths with spaces', () => {
  const bin = fakeApp(0)
  const r = spawnSync(bin, ['ticket', 'create', '--title', 'two words'], {
    encoding: 'utf8',
    cwd: '/',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=100', NODE_USE_ENV_PROXY: '1' },
  })
  expect(r.stderr).toBe('')
  const lines = r.stdout.trimEnd().split('\n')
  expect(lines.slice(0, 2)).toEqual(['nodeOptions=unset', 'proxy=unset'])
  expect(lines[2]).toMatch(/My Apps\/Pitter\.app\/Contents\/Resources\/cli\/pitter\.mjs$/)
  expect(lines.slice(3)).toEqual(['arg=ticket', 'arg=create', 'arg=--title', 'arg=two words'])
})

test('returns the exit code as is', () => {
  expect(spawnSync(fakeApp(2), ['x']).status).toBe(2)
})

test('does not spill errors and finishes its work even if the reader closes first', async () => {
  root = mkdtempSync(join(tmpdir(), 'krill-pipe-'))
  const p = spawn(process.execPath, [fileURLToPath(new URL('../out/cli/pitter.mjs', import.meta.url)), '--help'])
  p.stdout.destroy()
  let err = ''
  p.stderr.on('data', (d) => (err += d))
  expect(await new Promise((r) => p.once('close', r))).toBe(0)
  expect(err).toBe('')
})
