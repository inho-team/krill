import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@pitter/protocol'
import { deviceWhoami, ServerUnreachable } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { OfflineScreen } from '../src/mobile/OfflineScreen.js'
import { PairScreen } from '../src/mobile/PairScreen.js'
import { isIOS } from '../src/pwa/standalone.js'
import { applyAppearance } from '../src/settings/appearance.js'

afterEach(() => vi.unstubAllGlobals())

const answer = (r: Response | Error) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => (r instanceof Error ? Promise.reject(r) : r)),
  )

test('unpaired device (401) needs pairing', async () => {
  answer(new Response('{}', { status: 401 }))
  expect(await deviceWhoami('https://m')).toBeUndefined()
})

test('krill down behind tailscale (502) is unreachable, not unpaired', async () => {
  answer(new Response('bad gateway', { status: 502 }))
  await expect(deviceWhoami('https://m')).rejects.toBeInstanceOf(ServerUnreachable)
})

test('network error is unreachable', async () => {
  answer(new TypeError('Failed to fetch'))
  await expect(deviceWhoami('https://m')).rejects.toBeInstanceOf(ServerUnreachable)
})

test('non-json 200 is unreachable', async () => {
  answer(new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }))
  await expect(deviceWhoami('https://m')).rejects.toBeInstanceOf(ServerUnreachable)
})

test('offline screen shows ko and en copy and retries', () => {
  const retry = vi.fn()
  const { unmount } = render(
    <I18nProvider lang="ko">
      <OfflineScreen retry={retry} />
    </I18nProvider>,
  )
  expect(screen.getByText('맥의 Pitter에 연결할 수 없어요')).toBeTruthy()
  expect(
    screen.getByText('이 폰의 Tailscale이 켜져 있는지, 맥이 깨어 있고 Pitter가 실행 중인지 확인해 주세요.'),
  ).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
  expect(retry).toHaveBeenCalledOnce()
  unmount()
  render(
    <I18nProvider lang="en">
      <OfflineScreen retry={retry} />
    </I18nProvider>,
  )
  expect(screen.getByText("Can't reach Pitter on your Mac")).toBeTruthy()
  expect(
    screen.getByText('Check that Tailscale is on for this phone and that your Mac is awake with Pitter running.'),
  ).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
})

const pair = (installHint: boolean) =>
  render(
    <I18nProvider lang="en">
      <PairScreen code="ABCDEFGH" claim={vi.fn()} onDone={vi.fn()} installHint={installHint} />
    </I18nProvider>,
  )
const HINT = 'To use Pitter like an app, tap Share → Add to Home Screen first, then enter this code in the added app.'

test('pair screen shows the iOS install hint only when asked', () => {
  pair(true)
  expect(screen.getByText(HINT)).toBeTruthy()
})

test('pair screen hides the install hint by default', () => {
  pair(false)
  expect(screen.queryByText(HINT)).toBeNull()
})

test('isIOS covers iPhone and iPadOS desktop UA', () => {
  expect(isIOS('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true)
  expect(isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)
  expect(isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false)
  expect(isIOS('Mozilla/5.0 (Linux; Android 15)', 5)).toBe(false)
})

test('theme-color meta follows the light theme', () => {
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = '#000000'
  document.head.append(meta)
  applyAppearance(document.documentElement, { ...DEFAULT_SETTINGS, theme: 'light' }, false)
  expect(meta.content).toBe('#fffaf3')
  applyAppearance(document.documentElement, { ...DEFAULT_SETTINGS, theme: 'dark' }, false)
  expect(meta.content).toBe('#111827')
  meta.remove()
})
