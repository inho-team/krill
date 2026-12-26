import { expect, test } from 'vitest'
import { CAPTURE_SHOTS_MAX, captureCount, CaptureStep, CliCaptureShot, DemoScreen } from '../src/index.js'

test('refuses navigation, file upload and code execution', () => {
  expect(CaptureStep.safeParse({ do: 'click', target: 'text=Save' }).success).toBe(true)
  for (const a of [
    { do: 'goto', url: 'https://example.com' },
    { do: 'upload', target: 'text=File', paths: ['/etc/hosts'] },
    { do: 'evaluate', code: '1' },
  ])
    expect(CaptureStep.safeParse(a).success, a.do).toBe(false)
  expect(
    DemoScreen.safeParse({ id: 'home', name: { ko: 'Home', en: 'Home' }, ready: 'x', steps: [{ do: 'back' }] }).success,
  ).toBe(false)
})

test('allows 12 pictures, counting the automatic last one', () => {
  const shot = { do: 'screenshot' as const }
  const click = { do: 'click' as const, target: 'text=Next' }
  const ok = (steps: object[]) => CliCaptureShot.safeParse({ screen: 'home', steps }).success
  const full = Array.from({ length: CAPTURE_SHOTS_MAX }, () => shot)
  expect(ok(full)).toBe(true)
  expect(ok([...full, click])).toBe(false)
  expect(ok([...full, shot])).toBe(false)
  expect(captureCount({ steps: [] })).toBe(1)
  expect(captureCount({ steps: [shot, click] })).toBe(2)
})
