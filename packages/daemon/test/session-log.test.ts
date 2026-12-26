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
/** The screen restored from the records alone */
const rebuilt = (log: SessionLog) => Screen.from(log.load(), { cols: 80, rows: 10 }).snapshot()

test('reads back the records written', ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  log.appendOutput(Buffer.from('한글'))
  log.appendResize(40, 10)
  log.appendOutput(Buffer.from('끝'))
  expect(texts(SessionLog.open(dir))).toEqual(['한글', '40', '끝'])
  expect(SessionLog.open(dir).tail(6).toString()).toBe('글끝')
})

test('wherever the last record is cut, the earlier records are intact and writing can continue', ({
  onTestFinished,
}) => {
  const dir = tempDir(onTestFinished)
  const first = SessionLog.open(dir)
  first.appendOutput(Buffer.from('first'))
  first.appendOutput(Buffer.from('잘릴 기록'))
  const path = join(dir, 'log-0')
  const whole = readFileSync(path)
  const last = 5 + Buffer.byteLength('잘릴 기록')
  for (let cut = 1; cut <= last; cut++) {
    writeFileSync(path, whole.subarray(0, whole.length - cut))
    SessionLog.open(dir).appendOutput(Buffer.from('next'))
    expect(texts(SessionLog.open(dir))).toEqual(['first', 'next'])
  }
})

test('the same screen comes out after dying during a generation switch, and after the switch', async ({
  onTestFinished,
}) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  const screen = new Screen(80, 10)
  const add = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const data = Buffer.from(`\x1b[3${i % 8}mline ${i}\x1b[0m\r\n`)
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
  // Reads back through the previous generation, for comparison.
  const tail = SessionLog.open(dir).tail(524_288).toString()
  expect(tail).toContain('line 0\x1b')
  expect(tail).toContain('line 99\x1b[0m\r\n\x1b[34mline 100\x1b')
  log.beginRotate()(expected)
  expect(readdirSync(dir).sort()).toEqual(['checkpoint.json', 'log-1', 'log-2'])
})

test('a log with a resize is restored at the changed width', async ({ onTestFinished }) => {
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
  out(`${'x'.repeat(60)}\r\nend`)
  const expected = await screen.snapshot()
  expect(expected.cols).toBe(40)
  expect(await rebuilt(SessionLog.open(dir))).toEqual(expected)
})

test('if a write fails, marks the gap and continues writing', ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  let fail = false
  const log = SessionLog.open(dir, (path, data, flag) => {
    writeFileSync(path, fail ? (data as Buffer).subarray(0, 3) : data, { flag })
    if (fail) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
  })
  log.appendOutput(Buffer.from('first'))
  fail = true
  expect(() => log.appendOutput(Buffer.from('fail'))).toThrow('ENOSPC')
  fail = false
  expect(SessionLog.open(dir).damaged).toBe(false)
  log.appendOutput(Buffer.from('next'))
  expect(texts(SessionLog.open(dir))).toEqual(['first', 'next'])
  expect(SessionLog.open(dir).damaged).toBe(true)
})

test('if the checkpoint is corrupt, restores from the remaining logs and reports it', async ({ onTestFinished }) => {
  const dir = tempDir(onTestFinished)
  const log = SessionLog.open(dir)
  log.appendOutput(Buffer.from('first\r\n'))
  log.beginRotate()({ serialized: 'first\r\n', cols: 80, rows: 10 })
  log.appendOutput(Buffer.from('next'))
  expect(SessionLog.open(dir).damaged).toBe(false)
  writeFileSync(join(dir, 'checkpoint.json'), '')
  const broken = SessionLog.open(dir)
  expect(broken.damaged).toBe(true)
  expect((await rebuilt(broken)).serialized).toBe('first\r\nnext')
  expect(readdirSync(dir)).toContain('checkpoint.json.broken')
})

test('at a generation switch, an incomplete control sequence is carried to the new generation and not duplicated in the raw output', async ({
  onTestFinished,
}) => {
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
