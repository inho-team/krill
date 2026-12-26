import { act, fireEvent, render, screen } from '@testing-library/react'
import type { HostSummary } from '@pitter/protocol'
import { StrictMode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ScreenSwitch } from '../src/settings/ScreenSwitch.js'
import { connectedHost } from './fake-client.js'

type Daemon = NonNullable<HostSummary['daemon']>
const daemonOf = (over: Partial<Daemon> = {}): Daemon => ({
  state: 'connected',
  terminals: false,
  screen: { enabled: false },
  ...over,
})

function rig(daemon: Daemon, opts: { phone?: boolean; fail?: Error } = {}) {
  const calls: [string, boolean][] = []
  const api = {
    setScreen: async (hostId: string, enabled: boolean) => {
      calls.push([hostId, enabled])
      if (opts.fail) throw opts.fail
    },
  }
  const view = (d: Daemon) => (
    // Behaves the same when effects run twice, as in the dev server.
    <StrictMode>
      <I18nProvider lang="ko">
        <ScreenSwitch host={connectedHost({ daemon: d })} {...(opts.phone ? {} : { api })} />
      </I18nProvider>
    </StrictMode>
  )
  const ui = render(view(daemon))
  return { calls, rerender: (d: Daemon) => ui.rerender(view(d)) }
}
const flush = () => act(() => Promise.resolve())

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('turning on needs a second press after the warning, and turning off is immediate', async () => {
  const { calls, rerender } = rig(daemonOf())
  expect(screen.getByText('화면 보기 · 꺼짐')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  expect(calls).toEqual([])
  expect(screen.getByText(/앞에 앉은 것처럼 쓸 수 있어요\. 등록한 폰도 마찬가지예요\./)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  expect(screen.queryByText(/앞에 앉은 것처럼/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  await flush()
  expect(calls).toEqual([['h1', true]])
  rerender(daemonOf({ screen: { enabled: true, permission: { screen: true, input: true } } }))
  fireEvent.click(screen.getByRole('button', { name: '끄기' }))
  await flush()
  expect(calls).toEqual([
    ['h1', true],
    ['h1', false],
  ])
})

test('does not show as on until the daemon reports it is on', async () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  await flush()
  expect(screen.getByText('바꾸는 중…')).toBeTruthy()
  expect(screen.queryByText('화면 보기 · 켜짐')).toBeNull()
  expect(screen.queryByRole('button', { name: '끄기' })).toBeNull()
  rerender(daemonOf({ screen: { enabled: true } }))
  expect(screen.getByText('화면 보기 · 켜짐')).toBeTruthy()
  expect(screen.queryByText('바꾸는 중…')).toBeNull()
})

test('shows a failure when the state has not changed after 10 seconds', async () => {
  rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  await flush()
  act(() => void vi.advanceTimersByTime(9_900))
  expect(screen.getByText('바꾸는 중…')).toBeTruthy()
  act(() => void vi.advanceTimersByTime(200))
  expect(screen.getByRole('alert').textContent).toBe(
    '바꾸지 못했어요. 그 컴퓨터의 Pitter 데몬이 켜져 있는지 확인하세요.',
  )
  expect(screen.getByText('화면 보기 · 꺼짐')).toBeTruthy()
})

test('shows the same message when the server answers with a failure, and does not stay in the changing state', async () => {
  rig(daemonOf(), { fail: new ApiFailure({ code: 'daemon_screen_failed', message: 'server text' }) })
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  await flush()
  expect(screen.getByRole('alert').textContent).toMatch(/^바꾸지 못했어요\./)
  expect(screen.queryByText('바꾸는 중…')).toBeNull()
})

test('shows only the names of the missing permissions', () => {
  const { rerender } = rig(daemonOf({ screen: { enabled: true, permission: { screen: true, input: false } } }))
  const hint = () => document.body.textContent ?? ''
  expect(hint()).toContain('그 컴퓨터에서 krill Screen에 손쉬운 사용을 허용하세요.')
  expect(hint()).not.toContain('화면 및 시스템 오디오 녹음')
  expect(hint()).toContain('권한 창이 뜨지 않으면 화면을 껐다가 몇 초 뒤 다시 켜세요.')
  rerender(daemonOf({ screen: { enabled: true, permission: { screen: false, input: false } } }))
  expect(hint()).toContain('krill Screen에 화면 및 시스템 오디오 녹음, 손쉬운 사용을 허용하세요.')
  rerender(daemonOf({ screen: { enabled: true, permission: { screen: true, input: true } } }))
  expect(hint()).not.toContain('허용하세요')
  rerender(daemonOf({ screen: { enabled: true } }))
  expect(hint()).not.toContain('허용하세요')
  rerender(daemonOf({ screen: { enabled: false, permission: { screen: false, input: false } } }))
  expect(hint()).not.toContain('허용하세요')
})

test('a phone shows only the state, with no buttons', () => {
  rig(daemonOf({ screen: { enabled: true, permission: { screen: true, input: false } } }), { phone: true })
  expect(screen.getByText('화면 보기 · 켜짐')).toBeTruthy()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
  expect(screen.queryByText(/앞에 앉은 것처럼/)).toBeNull()
})

test('shows the last state and disables the button while the daemon is disconnected', () => {
  rig(daemonOf({ state: 'disconnected', reason: 'unreachable', screen: { enabled: true } }))
  expect(screen.getByText('화면 보기 · 켜짐')).toBeTruthy()
  expect((screen.getByRole('button', { name: '끄기' }) as HTMLButtonElement).disabled).toBe(true)
})

test('draws nothing for a daemon without the screen module', () => {
  const { rerender } = rig(daemonOf({ screen: undefined }))
  expect(document.body.textContent).toBe('')
  rerender(daemonOf())
  expect(document.body.textContent).not.toBe('')
})

test('finishes without waiting when the summary already has the requested value as the PUT lands', async () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  // The summary turns on before the response arrives.
  rerender(daemonOf({ screen: { enabled: true } }))
  await flush()
  expect(screen.queryByText('바꾸는 중…')).toBeNull()
  act(() => void vi.advanceTimersByTime(11_000))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('화면 보기 · 켜짐')).toBeTruthy()
})

test('does not show a failure when another place turned it on first and the PUT finds the same value', async () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  rerender(daemonOf({ screen: { enabled: true } }))
  // It is on now, so the confirm button is already gone and only turning off remains.
  expect(screen.queryByRole('button', { name: '화면 켜기' })).toBeNull()
  expect(screen.getByRole('button', { name: '끄기' })).toBeTruthy()
  act(() => void vi.advanceTimersByTime(11_000))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('the failure message disappears when the summary changes later', async () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  await flush()
  act(() => void vi.advanceTimersByTime(10_100))
  expect(screen.getByRole('alert')).toBeTruthy()
  rerender(daemonOf({ screen: { enabled: true } }))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('an open confirmation collapses when it is turned on elsewhere, and does not reappear when it turns off later', () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  expect(screen.getByText(/앞에 앉은 것처럼/)).toBeTruthy()
  rerender(daemonOf({ screen: { enabled: true } }))
  expect(screen.queryByText(/앞에 앉은 것처럼/)).toBeNull()
  rerender(daemonOf())
  expect(screen.queryByText(/앞에 앉은 것처럼/)).toBeNull()
  expect(screen.getByRole('button', { name: '켜기' })).toBeTruthy()
})

test('a phone shows that the connection is lost instead of the last value when the daemon disconnects', () => {
  rig(daemonOf({ state: 'disconnected', screen: { enabled: true } }), { phone: true })
  expect(screen.queryByText('화면 보기 · 켜짐')).toBeNull()
  expect(screen.getByText(/Pitter 데몬에 닿지 않아요/)).toBeTruthy()
})
