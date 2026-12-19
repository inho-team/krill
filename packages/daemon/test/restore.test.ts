import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  cleanup,
  ENTER,
  isAlive,
  printLine,
  sleep,
  spawnDriver,
  testDir,
  waitFor,
  win,
  type Driver,
} from './helpers.js'

type OnFinished = (fn: () => Promise<void>) => void

async function setup(onFinished: OnFinished) {
  const dir = testDir()
  const drivers: Driver[] = []
  onFinished(async () => {
    for (const d of drivers) await d.kill()
    await cleanup(dir)
  })
  const start = async () => {
    const d = await spawnDriver(dir)
    drivers.push(d)
    return d
  }
  const a = await start()
  const s = await a.create({ cwd: dir })
  return { dir, start, a, s, sessionFile: join(dir, 'sessions', s.id, 'session.json') }
}

const pause = (seconds: number) => (win ? `Start-Sleep ${seconds}; ` : `sleep ${seconds}; `)
/** n1. 부터 n<count>. 까지 빠르게 출력한다. */
const flood = (count: number) =>
  (win ? `[Console]::Out.Write((1..${count} | % { "n$_.\`r\`n" }) -join '')` : `seq -f 'n%.0f.' 1 ${count}`) + ENTER
const numbers = (text: string) => [...text.matchAll(/^n(\d+)\.$/gm)].map((m) => Number(m[1]))
const expectConsecutive = (list: number[]) => expect(list).toEqual(list.map((_, i) => list[0]! + i))
const count = (text: string, part: string) => text.split(part).length - 1

async function works(d: Driver, id: string) {
  await d.write(id, printLine('back', '-42'))
  await waitFor(async () => expect(await d.text(id)).toContain('back-42'))
}

test('데몬을 강제 종료해도 같은 셸에 다시 붙는다', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await a.write(s.id, pause(1) + printLine('한글', '-42'))
  expect(await a.text(s.id)).not.toContain('한글-42')
  await a.kill()
  await sleep(2500)
  const b = await start()
  expect(await b.list()).toEqual([{ ...s, alive: true, gap: false }])
  expect(count(await b.text(s.id), '한글-42')).toBe(1)
  await works(b, s.id)
})

test('512KiB를 넘긴 출력도 4MiB 안이면 남기고, 빠졌을 수 있다고 알린다', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await a.write(s.id, pause(1) + flood(200_000))
  await a.kill()
  await sleep(win ? 8000 : 3000)
  const b = await start()
  await waitFor(async () => expect(await b.text(s.id)).toContain('n200000.'))
  const seen = numbers(await b.text(s.id))
  expectConsecutive(seen)
  expect(seen.length).toBeGreaterThan(4900)
  expect((await b.list())[0]).toMatchObject({ alive: true, gap: true })
  await works(b, s.id)
})

test('4MiB를 넘기면 최근 출력을 남기고 빠졌다고 알린다', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await a.write(s.id, pause(1) + flood(700_000))
  await a.kill()
  await sleep(win ? 15_000 : 4000)
  const b = await start()
  await waitFor(async () => expect(await b.text(s.id)).toContain('n700000.'))
  expect((await b.list())[0]).toMatchObject({ alive: true, gap: true })
  await works(b, s.id)
  // 빠졌다는 표시는 데몬이 또 죽어도 남는다.
  await b.kill()
  const c = await start()
  expect((await c.list())[0]).toMatchObject({ alive: true, gap: true })
})

test('데몬이 없는 동안 끝난 셸은 마지막 출력과 종료 코드를 준다', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  const last = printLine('last', '-42').trimEnd()
  await a.write(s.id, `${pause(1)}${last}; exit 9${ENTER}`)
  await a.kill()
  await sleep(2500)
  const b = await start()
  expect((await b.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9, gap: false })
  expect(count(await b.text(s.id), 'last-42')).toBe(1)
  await b.kill()
  const c = await start()
  expect((await c.list())[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9, gap: false })
  expect(count(await c.text(s.id), 'last-42')).toBe(1)
})

test('다시 붙는 동안 나온 출력은 빠지거나 겹치지 않는다', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  const loop = win
    ? 'for($i=1;;$i++){"n$i.";Start-Sleep -Milliseconds 10}'
    : 'i=0; while :; do i=$((i+1)); echo "n$i."; sleep 0.01; done'
  await a.write(s.id, loop + ENTER)
  let d = a
  for (const at of [20, 80, 140]) {
    await waitFor(async () => expect(numbers(await d.text(s.id)).at(-1)).toBeGreaterThan(at))
    await d.kill()
    await sleep(200)
    d = await start()
  }
  await waitFor(async () => expect(numbers(await d.text(s.id)).at(-1)).toBeGreaterThan(200))
  const seen = numbers(await d.text(s.id))
  expect(seen[0]).toBe(1)
  expectConsecutive(seen)
  expect((await d.list())[0]!.gap).toBe(false)
})

test('바꾼 크기로 되살아난다', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await a.resize(s.id, 57, 20)
  await a.kill()
  const b = await start()
  expect((await b.list())[0]).toMatchObject({ cols: 57, rows: 20, alive: true })
  await works(b, s.id)
})

test('저장 정보가 깨져도 살아 있는 셸을 찾는다', async ({ onTestFinished }) => {
  const { start, a, s, sessionFile } = await setup(onTestFinished)
  await works(a, s.id)
  await a.kill()
  writeFileSync(sessionFile, '{"id":')
  const b = await start()
  expect(await b.list()).toEqual([{ ...s, gap: true }])
  expect(existsSync(`${sessionFile}.broken`)).toBe(true)
  await works(b, s.id)
})

test('세션 폴더가 없어져도 셸을 같은 세션으로 되찾고 유령을 남기지 않는다', async ({ onTestFinished }) => {
  const { dir, start, a, s } = await setup(onTestFinished)
  await a.kill()
  await rm(join(dir, 'sessions', s.id), { recursive: true })
  const b = await start()
  expect(await b.list()).toEqual([{ ...s, gap: true }])
  await b.kill()
  const c = await start()
  expect(await c.list()).toEqual([{ ...s, gap: true }])
  await works(c, s.id)
})

test('호스트까지 죽으면 마지막 화면을 남기고 끝났다고 알린다', async ({ onTestFinished }) => {
  const { start, a, s, sessionFile } = await setup(onTestFinished)
  const done = await a.create({ cwd: s.cwd })
  await a.write(done.id, `exit 3${ENTER}`)
  await waitFor(async () => expect((await a.list())[1]).toMatchObject({ alive: false, exitCode: 3 }))
  await works(a, s.id)
  await a.kill()
  // 이 시험이 띄운 호스트다.
  const { hostPid } = JSON.parse(readFileSync(sessionFile, 'utf8')) as { hostPid: number }
  process.kill(hostPid, 'SIGTERM')
  await waitFor(() => expect(isAlive(hostPid)).toBe(false))
  const b = await start()
  const [lost, finished] = [s, done].map(async (x) => (await b.list()).find((y) => y.id === x.id))
  expect(await lost).toMatchObject({ alive: false, gap: true })
  expect(await lost).not.toHaveProperty('exitCode')
  // 전부터 끝나 있던 세션은 잃은 것이 없다.
  expect(await finished).toMatchObject({ alive: false, exitCode: 3, gap: false })
  expect(await b.text(s.id)).toContain('back-42')
  await b.close(s.id)
  expect(await b.list()).toHaveLength(1)
})

test('데몬이 살아 있으면 두 번째는 거절되고 첫 번째는 계속된다', async ({ onTestFinished }) => {
  const { start, a, s } = await setup(onTestFinished)
  await expect(start()).rejects.toThrow('호스트가 연결을 받지 않았다')
  await works(a, s.id)
})
