import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'vitest'

const launcher = fileURLToPath(new URL('../cli/pitter', import.meta.url))
let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** 공백이 든 경로에 가짜 앱을 만들고, 다른 폴더의 상대 링크를 두 번 거쳐 실행한다. */
function fakeApp(exitCode: number) {
  root = mkdtempSync(join(tmpdir(), 'krill-launcher-'))
  const contents = join(root, 'My Apps/Pitter.app/Contents')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(contents, 'Resources/cli'), { recursive: true })
  mkdirSync(join(root, 'bin'))
  copyFileSync(launcher, join(contents, 'Resources/cli/krill'))
  chmodSync(join(contents, 'Resources/cli/krill'), 0o755)
  const app = join(contents, 'MacOS/Pitter')
  writeFileSync(
    app,
    `#!/bin/sh\necho "asNode=$ELECTRON_RUN_AS_NODE"\necho "nodeOptions=\${NODE_OPTIONS-unset}"\necho "proxy=\${NODE_USE_ENV_PROXY-unset}"\nfor a in "$@"; do echo "arg=$a"; done\nexit ${exitCode}\n`,
  )
  chmodSync(app, 0o755)
  symlinkSync('../My Apps/Pitter.app/Contents/Resources/cli/krill', join(root, 'bin/krill-real'))
  symlinkSync('krill-real', join(root, 'bin/krill'))
  return join(root, 'bin/krill')
}

test('링크와 공백 경로로도 앱의 Node로 실행된다', () => {
  const bin = fakeApp(0)
  const r = spawnSync(bin, ['ticket', 'create', '--title', '두 단어'], {
    encoding: 'utf8',
    cwd: '/',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=100', NODE_USE_ENV_PROXY: '1' },
  })
  expect(r.stderr).toBe('')
  const lines = r.stdout.trimEnd().split('\n')
  expect(lines.slice(0, 3)).toEqual(['asNode=1', 'nodeOptions=unset', 'proxy=unset'])
  expect(lines[3]).toMatch(/My Apps\/Pitter\.app\/Contents\/Resources\/cli\/pitter\.mjs$/)
  expect(lines.slice(4)).toEqual(['arg=ticket', 'arg=create', 'arg=--title', 'arg=두 단어'])
})

test('종료 코드를 그대로 돌려준다', () => {
  expect(spawnSync(fakeApp(2), ['x']).status).toBe(2)
})

test('받는 쪽이 먼저 닫혀도 오류를 쏟지 않고 할 일을 마친다', async () => {
  root = mkdtempSync(join(tmpdir(), 'krill-pipe-'))
  const p = spawn(process.execPath, [fileURLToPath(new URL('../out/cli/pitter.mjs', import.meta.url)), '--help'])
  p.stdout.destroy()
  let err = ''
  p.stderr.on('data', (d) => (err += d))
  expect(await new Promise((r) => p.once('close', r))).toBe(0)
  expect(err).toBe('')
})
