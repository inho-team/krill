import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, test } from 'vitest'
import { build } from 'esbuild'
import type { Session } from '../src/session-store.js'
import { BINARY, cleanup, PRINT_MARKER, root, SHELL, sleep, testDir, waitFor } from './helpers.js'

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

/** 데몬을 별도 프로세스로 띄운다. kill()은 비정상 종료(SIGKILL)를 흉내 낸다. */
async function spawnDaemon(dir: string) {
  const child = spawn(process.execPath, [await bundled, dir, BINARY], { stdio: ['pipe', 'pipe', 'pipe'] })
  const waiting: ((v: any) => void)[] = []
  const exited = new Promise<void>((r) => child.once('exit', () => r()))
  let stderr = ''
  child.stderr.on('data', (d) => (stderr += d))
  createInterface({ input: child.stdout }).on('line', (line) => waiting.shift()?.(JSON.parse(line)))
  const next = () =>
    new Promise<any>((ok, fail) => {
      waiting.push(ok)
      void exited.then(() => fail(new Error(stderr || '데몬이 끝났다')))
    })
  const call = async (command: object) => {
    const reply = next()
    child.stdin.write(`${JSON.stringify(command)}\n`)
    const { ok, value, error } = await reply
    if (!ok) throw new Error(error)
    return value
  }
  await next()
  return {
    create: (): Promise<Session> => call({ op: 'create', file: SHELL, args: [], cwd: '/tmp' }),
    write: (id: string, text: string): Promise<void> => call({ op: 'write', id, text }),
    screen: (id: string): Promise<string> => call({ op: 'screen', id }),
    list: (): Promise<Session[]> => call({ op: 'list' }),
    close: (id: string): Promise<void> => call({ op: 'close', id }),
    kill: async () => {
      child.kill('SIGKILL')
      await exited
    },
  }
}

const count = (text: string, part: string) => text.split(part).length - 1

async function setup(onTestFinished: (fn: () => Promise<void>) => void) {
  const dir = testDir()
  const daemons: { kill(): Promise<void> }[] = []
  onTestFinished(async () => {
    for (const d of daemons) await d.kill()
    await cleanup(dir)
  })
  return async () => {
    const d = await spawnDaemon(dir)
    daemons.push(d)
    return d
  }
}

test('데몬을 강제 종료해도 같은 셸에 다시 붙는다', async ({ onTestFinished }) => {
  const start = await setup(onTestFinished)
  const a = await start()
  const s = await a.create()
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
  const s = await a.create()
  await a.write(s.id, 'sleep 1; exit 9\n')
  await a.kill()
  await sleep(2000)
  const b = await start()
  expect((await b.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9 })
})

test('한도를 넘긴 출력은 빠진 구간이 있다고 알린다', async ({ onTestFinished }) => {
  const start = await setup(onTestFinished)
  const a = await start()
  const s = await a.create()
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
  await a.create()
  await expect(start()).rejects.toThrow('controller_already_connected')
  expect((await a.list())[0]!.alive).toBe(true)
})
