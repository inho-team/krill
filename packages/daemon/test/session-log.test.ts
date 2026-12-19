import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Screen } from '../src/screen.js'
import { SessionLog } from '../src/session-log.js'
import { testDir } from './helpers.js'

type OnFinished = (fn: () => Promise<void>) => void
function tempDir(onFinished: OnFinished): string {
  const dir = testDir()
  onFinished(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const texts = (log: SessionLog) =>
  log.load().records.map((r) => (r.type === 'output' ? r.data.toString() : `${r.cols}`))
/** 기록만으로 되살린 화면 */
const rebuilt = (log: SessionLog) => Screen.from(log.load(), { cols: 80, rows: 10 }).snapshot()

test('쓴 기록을 다시 읽는다', ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  log.appendOutput(Buffer.from('한글'))
  log.appendResize(40, 10)
  log.appendOutput(Buffer.from('끝'))
  expect(texts(SessionLog.open(dir))).toEqual(['한글', '40', '끝'])
  expect(SessionLog.open(dir).tail(6).toString()).toBe('글끝')
})

test('마지막 기록이 어디에서 잘려도 앞 기록은 온전하고 이어 쓸 수 있다', ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const first = SessionLog.open(dir)
  first.appendOutput(Buffer.from('앞'))
  first.appendOutput(Buffer.from('잘릴 기록'))
  const path = join(dir, 'log-0')
  const whole = readFileSync(path)
  const last = 5 + Buffer.byteLength('잘릴 기록')
  for (let cut = 1; cut <= last; cut++) {
    writeFileSync(path, whole.subarray(0, whole.length - cut))
    SessionLog.open(dir).appendOutput(Buffer.from('뒤'))
    expect(texts(SessionLog.open(dir))).toEqual(['앞', '뒤'])
  }
})

test('세대를 바꾸는 중에 죽어도, 바꾼 뒤에도 같은 화면이 나온다', async ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  const screen = new Screen(80, 10)
  const add = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const data = Buffer.from(`\x1b[3${i % 8}m줄 ${i}\x1b[0m\r\n`)
      log.appendOutput(data)
      screen.write(data)
    }
  }
  add(0, 100)
  const commit = log.beginRotate()
  const checkpoint = await screen.snapshot()
  add(100, 200)
  const expected = await screen.snapshot()
  expect(await rebuilt(SessionLog.open(dir))).toEqual(expected)
  commit(checkpoint)
  expect(await rebuilt(SessionLog.open(dir))).toEqual(expected)
  expect(SessionLog.open(dir).load().records).toHaveLength(100)
  // 대조용으로 직전 세대까지 이어서 읽는다.
  const tail = SessionLog.open(dir).tail(524_288).toString()
  expect(tail).toContain('줄 0\x1b')
  expect(tail).toContain('줄 99\x1b[0m\r\n\x1b[34m줄 100\x1b')
  log.beginRotate()(expected)
  expect(readdirSync(dir).sort()).toEqual(['checkpoint.json', 'log-1', 'log-2'])
})

test('크기를 바꾼 기록은 바뀐 폭으로 되살아난다', async ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  const screen = new Screen(80, 10)
  const out = (text: string) => {
    log.appendOutput(Buffer.from(text))
    screen.write(Buffer.from(text))
  }
  out(`${'가'.repeat(35)}\r\n`)
  log.appendResize(40, 10)
  screen.resize(40, 10)
  out(`${'x'.repeat(60)}\r\n끝`)
  const expected = await screen.snapshot()
  expect(expected.cols).toBe(40)
  expect(await rebuilt(SessionLog.open(dir))).toEqual(expected)
})

test('쓰다가 실패하면 빠진 자리를 표시하고 이어 쓴다', ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  let fail = false
  const log = SessionLog.open(dir, (path, data, flag) => {
    writeFileSync(path, fail ? (data as Buffer).subarray(0, 3) : data, { flag })
    if (fail) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
  })
  log.appendOutput(Buffer.from('앞'))
  fail = true
  expect(() => log.appendOutput(Buffer.from('실패'))).toThrow('ENOSPC')
  fail = false
  expect(SessionLog.open(dir).damaged).toBe(false)
  log.appendOutput(Buffer.from('뒤'))
  expect(texts(SessionLog.open(dir))).toEqual(['앞', '뒤'])
  expect(SessionLog.open(dir).damaged).toBe(true)
})

test('체크포인트가 깨졌으면 남은 로그로 되살리고 알린다', async ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  log.appendOutput(Buffer.from('앞\r\n'))
  log.beginRotate()({ serialized: '앞\r\n', cols: 80, rows: 10 })
  log.appendOutput(Buffer.from('뒤'))
  expect(SessionLog.open(dir).damaged).toBe(false)
  writeFileSync(join(dir, 'checkpoint.json'), '')
  const broken = SessionLog.open(dir)
  expect(broken.damaged).toBe(true)
  expect((await rebuilt(broken)).serialized).toBe('앞\r\n뒤')
  expect(readdirSync(dir)).toContain('checkpoint.json.broken')
})

test('세대가 바뀔 때 덜 온 제어 문자는 새 세대로 넘기고 원시 출력에는 겹치지 않는다', async ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  const screen = new Screen(80, 10)
  const out = (text: string) => {
    log.appendOutput(Buffer.from(text))
    screen.write(Buffer.from(text))
  }
  out('A\x1b[3')
  const commit = log.beginRotate()
  log.appendCarry(screen.held)
  const checkpoint = await screen.snapshot()
  out('1mRED')
  const expected = await screen.snapshot()
  expect(await rebuilt(SessionLog.open(dir))).toEqual(expected)
  commit(checkpoint)
  expect(await rebuilt(SessionLog.open(dir))).toEqual(expected)
  expect(SessionLog.open(dir).tail(1000).toString()).toBe('A\x1b[31mRED')
})
