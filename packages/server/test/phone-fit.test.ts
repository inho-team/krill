import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { PhoneFit, type FitEvent } from '../src/terminals/phone-fit.js'

type Call = { handle: string; size: unknown }

function setup(settings = { keepPhoneSize: false, restoreMinutes: 5 }, minuteMs?: number) {
  const calls: Call[] = []
  const events: FitEvent[] = []
  const fit = new PhoneFit({
    resize: async (_hostId, handle, size) => {
      calls.push({ handle, size })
      return size === 'restore'
        ? { mode: 'desktop-fit' as const, cols: 120, rows: 40 }
        : { mode: 'mobile-fit' as const, ...size }
    },
    settings: () => settings,
    log: () => {},
    ...(minuteMs ? { minuteMs } : {}),
  })
  fit.on('fit', (e: FitEvent) => events.push(e))
  return { fit, calls, events, settings }
}
const phoneA = { id: 'a' }
const phoneB = { id: 'b' }

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }))
afterEach(() => vi.useRealTimers())

test('phone attach calls mobile-fit with phone size', async () => {
  const { fit, calls, events } = setup()
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  expect(calls).toEqual([{ handle: 't1', size: { cols: 40, rows: 20 } }])
  expect(events.at(-1)).toMatchObject({ hostId: 'h', terminalId: 't1', mode: 'phone', cols: 40, rows: 20 })
  expect(fit.state('h', 't1')).toMatchObject({ mode: 'phone' })
})

test('restores after delay when last phone leaves', async () => {
  const { fit, calls, events } = setup()
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  await fit.attach(phoneB, 'h', 't1', { cols: 40, rows: 20 })
  fit.detach(phoneA, 'h', 't1')
  expect(events.at(-1)?.restoreAt).toBeUndefined()
  fit.detach(phoneB, 'h', 't1')
  expect(events.at(-1)).toMatchObject({ mode: 'phone', restoreAt: Date.now() + 5 * 60_000 })
  await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
  expect(calls.filter((c) => c.size === 'restore')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(calls.filter((c) => c.size === 'restore')).toHaveLength(1)
  expect(events.at(-1)).toMatchObject({ mode: 'desktop' })
  expect(fit.state('h', 't1')).toBeUndefined()
})

test('phone returning cancels restore', async () => {
  const { fit, calls } = setup()
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  fit.detach(phoneA, 'h', 't1')
  await vi.advanceTimersByTimeAsync(60_000)
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(calls.filter((c) => c.size === 'restore')).toHaveLength(0)
})

test('keep phone size skips restore', async () => {
  const { fit, calls, events } = setup({ keepPhoneSize: true, restoreMinutes: 5 })
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  fit.detachAll(phoneA)
  await vi.advanceTimersByTimeAsync(60 * 60_000)
  expect(calls.filter((c) => c.size === 'restore')).toHaveLength(0)
  expect(events.at(-1)).toMatchObject({ mode: 'phone' })
  expect(events.at(-1)?.restoreAt).toBeUndefined()
})

test('desktop restore button restores now and broadcasts desktop fit', async () => {
  const { fit, calls, events } = setup()
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  await fit.restore('h', 't1')
  expect(calls.at(-1)).toEqual({ handle: 't1', size: 'restore' })
  expect(events.at(-1)).toMatchObject({ mode: 'desktop', cols: 120, rows: 40 })
})

test('phone resize refits while phone is attached', async () => {
  const { fit, calls } = setup()
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  expect(fit.isPhone(phoneA, 'h', 't1')).toBe(true)
  expect(fit.isPhone(phoneB, 'h', 't1')).toBe(false)
  await fit.resize(phoneA, 'h', 't1', { cols: 50, rows: 22 })
  expect(calls.at(-1)).toEqual({ handle: 't1', size: { cols: 50, rows: 22 } })
})

test('close restores phone-fit terminals', async () => {
  const { fit, calls } = setup({ keepPhoneSize: true, restoreMinutes: 5 })
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  await fit.attach(phoneA, 'h', 't2', { cols: 40, rows: 20 })
  fit.detachAll(phoneA)
  await fit.closeAll()
  expect(
    calls
      .filter((c) => c.size === 'restore')
      .map((c) => c.handle)
      .sort(),
  ).toEqual(['t1', 't2'])
})

test('restore delay uses minute length option', async () => {
  const { fit, calls } = setup({ keepPhoneSize: false, restoreMinutes: 2 }, 1000)
  await fit.attach(phoneA, 'h', 't1', { cols: 40, rows: 20 })
  fit.detach(phoneA, 'h', 't1')
  await vi.advanceTimersByTimeAsync(1999)
  expect(calls.filter((c) => c.size === 'restore')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(calls.filter((c) => c.size === 'restore')).toHaveLength(1)
})
