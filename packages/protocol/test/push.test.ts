import { expect, test } from 'vitest'
import { DEFAULT_SETTINGS, PushSubscribeInput, alertAllowed, alertText, type PitterSettings } from '../src/index.js'

const at = (h: number, m = 0) => new Date(2026, 11, 19, h, m)
const withNotify = (n: Partial<PitterSettings['notify']>): PitterSettings => ({
  ...DEFAULT_SETTINGS,
  notify: { ...DEFAULT_SETTINGS.notify, ...n },
})

test('do not disturb blocks from 23:00 until before 08:00', () => {
  const s = withNotify({ dnd: true })
  expect(alertAllowed(s, 'needsYou', at(22, 59))).toBe(true)
  expect(alertAllowed(s, 'needsYou', at(23, 0))).toBe(false)
  expect(alertAllowed(s, 'phone', at(7, 59))).toBe(false)
  expect(alertAllowed(s, 'needsYou', at(8, 0))).toBe(true)
  expect(alertAllowed(s, 'test', at(2, 0))).toBe(true)
})

test('blocks items that are off, and always sends Phone alert and tests', () => {
  const off = withNotify({ needsYou: false, workDone: false, inbox: false, pushPr: false })
  for (const k of ['needsYou', 'workDone', 'inbox', 'pushPr'] as const) expect(alertAllowed(off, k, at(12))).toBe(false)
  expect(alertAllowed({ ...off, usage: { ...off.usage, alert80: false } }, 'alert80', at(12))).toBe(false)
  expect(alertAllowed(off, 'phone', at(12))).toBe(true)
  expect(alertAllowed(off, 'test', at(12))).toBe(true)
  expect(alertAllowed(DEFAULT_SETTINGS, 'pushPr', at(12))).toBe(false)
  expect(alertAllowed(DEFAULT_SETTINGS, 'needsYou', at(12))).toBe(true)
})

test('writes the text in the device language', () => {
  expect(alertText('en', { kind: 'needsYou', name: 'Seoha', tag: 't' })).toEqual({
    title: 'Seoha needs you',
    body: 'Open Pitter to answer.',
  })
  expect(alertText('ko', { kind: 'needsYou', name: '서하', tag: 't' }).title).toBe('서하 님이 기다려요')
  expect(alertText('ko', { kind: 'phone', detail: 'PIT-1 끝', tag: 't' })).toEqual({
    title: 'Pitter',
    body: 'PIT-1 끝',
  })
  for (const lang of ['en', 'ko'] as const)
    for (const kind of ['needsYou', 'workDone', 'inbox', 'pushPr', 'alert80', 'phone', 'test'] as const) {
      const t = alertText(lang, { kind, name: 'A', detail: 'B', tag: 'x' })
      expect(t.title.length).toBeGreaterThan(0)
      expect(t.body.length).toBeGreaterThan(0)
    }
})

test('a subscription accepts only an https address and keys', () => {
  const ok = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: 'BAbc_-', auth: 'xyz' },
    lang: 'ko',
  }
  expect(PushSubscribeInput.safeParse(ok).success).toBe(true)
  expect(PushSubscribeInput.safeParse({ ...ok, endpoint: 'http://x.test/a' }).success).toBe(false)
  expect(PushSubscribeInput.safeParse({ ...ok, keys: { p256dh: 'a b', auth: 'x' } }).success).toBe(false)
  expect(PushSubscribeInput.safeParse({ ...ok, lang: 'fr' }).success).toBe(false)
  expect(PushSubscribeInput.safeParse({ ...ok, extra: 1 }).success).toBe(false)
})
