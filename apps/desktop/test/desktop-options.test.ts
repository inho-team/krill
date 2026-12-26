import { expect, test } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { defaultDesktopOptions } from '@pitter/protocol'
import { desktopOptions, releaseAction, verifiedRelease } from '../src/desktop-options.js'

test('데스크톱 설정은 한 항목만 바꿔도 이전 선택을 보존하고 잘못된 항목을 거부한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-options-'))
  try {
    const file = join(dir, 'desktop.json')
    const api = desktopOptions(file)
    expect(api.get()).toEqual(defaultDesktopOptions)
    api.save({ automaticUpdateMode: 'off', showMenuBarIcon: false })
    api.save({ updateDelayDays: 7 })
    expect(() => api.save({ updateDelayDays: -1 })).toThrow()
    expect(() => api.save({ updateDelayDays: 4 })).toThrow()
    expect(() => api.save({ automaticUpdateMode: 'auto', other: 1 })).toThrow()
    expect(desktopOptions(file).get()).toMatchObject({
      automaticUpdateMode: 'off',
      showMenuBarIcon: false,
      updateDelayDays: 7,
    })
    writeFileSync(file, JSON.stringify({ automaticUpdateMode: 'off', updateDelayDays: 4 }))
    expect(desktopOptions(file).get()).toEqual({ ...defaultDesktopOptions, automaticUpdateMode: 'off' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('출시 시각을 기준으로 지정한 날이 지난 뒤에만 자동으로 받으며 수동 확인은 항상 묻는다', () => {
  const published = '2026-01-31T22:30:00Z'
  const now = Date.parse(published) + 7 * 86400000
  const auto = { ...defaultDesktopOptions, automaticUpdateMode: 'auto', updateDelayDays: 7 } as const
  expect(releaseAction(auto, published, false, now - 1)).toBe('off')
  expect(releaseAction(auto, published, false, now)).toBe('auto')
  expect(releaseAction(auto, 'invalid', false, now)).toBe('off')
  expect(releaseAction(auto, published, true, now - 1)).toBe('notify')
  expect(releaseAction({ ...auto, automaticUpdateMode: 'off' }, published, true, now)).toBe('notify')
  expect(releaseAction({ ...auto, automaticUpdateMode: 'off' }, published, false, now)).toBe('off')
  expect(releaseAction(defaultDesktopOptions, undefined, false, now)).toBe('notify')
})

test('자동 다운로드는 재시작 후에도 마지막으로 검증한 파일을 구분한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-receipt-'))
  try {
    const file = join(dir, 'verified')
    const installer = join(dir, 'pitter.dmg')
    expect(verifiedRelease(file).matches('first')).toBe(false)
    verifiedRelease(file).remember('first', installer)
    expect(verifiedRelease(file).matches('first')).toBe(true)
    expect(verifiedRelease(file).matches('second')).toBe(false)
    expect(verifiedRelease(file).saved('first')).toBeUndefined()
    writeFileSync(installer, 'abc')
    expect(verifiedRelease(file).saved('first')).toBe(installer)
    expect(verifiedRelease(file).saved('second')).toBeUndefined()
    // 0.5.0까지 적은 파일에는 해시만 있다.
    writeFileSync(file, 'first')
    expect(verifiedRelease(file).matches('first')).toBe(true)
    expect(verifiedRelease(file).saved('first')).toBeUndefined()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
