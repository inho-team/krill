import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { build } from 'esbuild'
import { spawnDaemon } from '../src/daemon-process.js'
import { BINARY, cleanup, isAlive, PRINT_MARKER, root, SHELL, sleep, testDir, waitFor } from './helpers.js'

const bundled = (async () => {
  const outfile = join(root, 'out/test/daemon-main.mjs')
  mkdirSync(join(root, 'out/test'), { recursive: true })
  await build({
    entryPoints: [join(root, 'src/daemon-main.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
  })
  return outfile
})()

const count = (text: string, part: string) => text.split(part).length - 1

async function setup(onTestFinished: (fn: () => Promise<void>) => void) {
  const dir = testDir()
  const daemons: { kill(): Promise<void> }[] = []
  onTestFinished(async () => {
    for (const d of daemons) await d.kill()
    await cleanup(dir)
  })
  return async () => {
    const d = await spawnDaemon(dir, { script: await bundled, binary: BINARY })
    daemons.push(d)
    return d
  }
}

test('데몬을 강제 종료해도 같은 셸에 다시 붙는다', async ({ onTestFinished }) => {
  const start = await setup(onTestFinished)
  const a = await start()
  const s = await a.create({ file: SHELL, args: [], cwd: '/tmp' })
  await a.write(s.id, "sleep 1; printf 'GAP-%s\\n' $((40+2))\n")
  await a.kill()
  await sleep(2000)
  const b = await start()
  expect((await b.list())[0]).toMatchObject({ id: s.id, pid: s.pid, alive: true, gap: false })
  expect(count(await b.screen(s.id), 'GAP-42')).toBe(1)
  await b.write(s.id, PRINT_MARKER)
  await waitFor(async () => expect(await b.screen(s.id)).toContain('한글-42'))
})

test('데몬이 없는 동안 끝난 셸은 종료 코드를 준다', async ({ onTestFinished }) => {
  const start = await setup(onTestFinished)
  const a = await start()
  const s = await a.create({ file: SHELL, args: [], cwd: '/tmp' })
  await a.write(s.id, 'sleep 1; exit 9\n')
  await a.kill()
  await sleep(2000)
  const b = await start()
  expect((await b.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9 })
})

test('한도를 넘긴 출력은 빠진 구간이 있다고 알린다', async ({ onTestFinished }) => {
  const start = await setup(onTestFinished)
  const a = await start()
  const s = await a.create({ file: SHELL, args: [], cwd: '/tmp' })
  await a.write(s.id, "sleep 1; head -c 6291456 /dev/zero | tr '\\0' 'x'; printf 'END-%s\\n' $((40+2))\n")
  await a.kill()
  await sleep(3000)
  const b = await start()
  expect((await b.list())[0]!.gap).toBe(true)
  expect(await b.screen(s.id)).toContain('END-42')
})

test('데몬이 살아 있으면 두 번째 데몬은 거절된다', async ({ onTestFinished }) => {
  const start = await setup(onTestFinished)
  const a = await start()
  await a.create({ file: SHELL, args: [], cwd: '/tmp' })
  await expect(start()).rejects.toThrow('controller_already_connected')
  expect((await a.list())[0]!.alive).toBe(true)
})

test('호스트에 기록이 없는 셸은 출력이 빠졌을 수 있다고 알린다', async ({ onTestFinished }) => {
  const start = await setup(onTestFinished)
  const a = await start()
  const s = await a.create({ file: SHELL, args: [], cwd: '/tmp' })
  await a.kill()
  // 이 시험이 방금 띄운 호스트다.
  process.kill(a.hostPid, 'SIGTERM')
  await waitFor(() => expect(isAlive(a.hostPid)).toBe(false))
  const b = await start()
  const [found] = await b.list()
  expect(found).toMatchObject({ id: s.id, alive: false, gap: true })
  expect(found!.exitCode).toBeUndefined()
})
