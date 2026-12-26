import { expect, test } from 'vitest'
import { CAPTURE_SHOTS_MAX, captureCount, CaptureStep, CliCaptureShot, DemoScreen } from '../src/index.js'

test('주소 이동, 파일 올리기, 코드 실행은 받지 않는다', () => {
  expect(CaptureStep.safeParse({ do: 'click', target: 'text=저장' }).success).toBe(true)
  for (const a of [
    { do: 'goto', url: 'https://example.com' },
    { do: 'upload', target: 'text=파일', paths: ['/etc/hosts'] },
    { do: 'evaluate', code: '1' },
  ])
    expect(CaptureStep.safeParse(a).success, a.do).toBe(false)
  expect(
    DemoScreen.safeParse({ id: 'home', name: { ko: '홈', en: 'Home' }, ready: 'x', steps: [{ do: 'back' }] }).success,
  ).toBe(false)
})

test('사진은 끝에 저절로 찍는 것까지 세어 12장이 끝이다', () => {
  const shot = { do: 'screenshot' as const }
  const click = { do: 'click' as const, target: 'text=다음' }
  const ok = (steps: object[]) => CliCaptureShot.safeParse({ screen: 'home', steps }).success
  const full = Array.from({ length: CAPTURE_SHOTS_MAX }, () => shot)
  expect(ok(full)).toBe(true)
  expect(ok([...full, click])).toBe(false)
  expect(ok([...full, shot])).toBe(false)
  expect(captureCount({ steps: [] })).toBe(1)
  expect(captureCount({ steps: [shot, click] })).toBe(2)
})
