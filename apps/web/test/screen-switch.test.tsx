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
    // 개발 서버처럼 효과를 두 번 돌려도 같은 동작이어야 한다.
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

test('켜려면 경고를 보고 한 번 더 눌러야 하고, 끄기는 바로 된다', async () => {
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

test('데몬이 켜졌다고 알리기 전에는 켜짐으로 보이지 않는다', async () => {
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

test('10초가 지나도 상태가 바뀌지 않으면 실패로 보인다', async () => {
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

test('서버가 실패로 답하면 같은 안내를 보이고 바꾸는 중으로 두지 않는다', async () => {
  rig(daemonOf(), { fail: new ApiFailure({ code: 'daemon_screen_failed', message: '서버 문구' }) })
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  await flush()
  expect(screen.getByRole('alert').textContent).toMatch(/^바꾸지 못했어요\./)
  expect(screen.queryByText('바꾸는 중…')).toBeNull()
})

test('빠진 권한의 이름만 보인다', () => {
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

test('폰에서는 상태만 보이고 단추가 없다', () => {
  rig(daemonOf({ screen: { enabled: true, permission: { screen: true, input: false } } }), { phone: true })
  expect(screen.getByText('화면 보기 · 켜짐')).toBeTruthy()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
  expect(screen.queryByText(/앞에 앉은 것처럼/)).toBeNull()
})

test('데몬이 끊겨 있으면 마지막 상태를 보이고 단추를 끈다', () => {
  rig(daemonOf({ state: 'disconnected', reason: 'unreachable', screen: { enabled: true } }))
  expect(screen.getByText('화면 보기 · 켜짐')).toBeTruthy()
  expect((screen.getByRole('button', { name: '끄기' }) as HTMLButtonElement).disabled).toBe(true)
})

test('화면 모듈이 없는 데몬이면 아무것도 그리지 않는다', () => {
  const { rerender } = rig(daemonOf({ screen: undefined }))
  expect(document.body.textContent).toBe('')
  rerender(daemonOf())
  expect(document.body.textContent).not.toBe('')
})

test('PUT이 닿았을 때 요약이 이미 요청한 값이면 기다리지 않고 끝낸다', async () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  // 답이 오기 전에 요약이 먼저 켜짐으로 바뀐다.
  rerender(daemonOf({ screen: { enabled: true } }))
  await flush()
  expect(screen.queryByText('바꾸는 중…')).toBeNull()
  act(() => void vi.advanceTimersByTime(11_000))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('화면 보기 · 켜짐')).toBeTruthy()
})

test('다른 곳에서 먼저 켜서 PUT 때 이미 같은 값이어도 실패로 보이지 않는다', async () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  rerender(daemonOf({ screen: { enabled: true } }))
  // 켜짐이 되었으므로 확인 단추는 이미 사라졌고, 끄기만 남는다.
  expect(screen.queryByRole('button', { name: '화면 켜기' })).toBeNull()
  expect(screen.getByRole('button', { name: '끄기' })).toBeTruthy()
  act(() => void vi.advanceTimersByTime(11_000))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('실패 문구는 요약이 나중에 바뀌면 사라진다', async () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  fireEvent.click(screen.getByRole('button', { name: '화면 켜기' }))
  await flush()
  act(() => void vi.advanceTimersByTime(10_100))
  expect(screen.getByRole('alert')).toBeTruthy()
  rerender(daemonOf({ screen: { enabled: true } }))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('켜기 확인을 연 채 다른 곳에서 켜지면 확인이 접히고, 나중에 꺼져도 저절로 나타나지 않는다', () => {
  const { rerender } = rig(daemonOf())
  fireEvent.click(screen.getByRole('button', { name: '켜기' }))
  expect(screen.getByText(/앞에 앉은 것처럼/)).toBeTruthy()
  rerender(daemonOf({ screen: { enabled: true } }))
  expect(screen.queryByText(/앞에 앉은 것처럼/)).toBeNull()
  rerender(daemonOf())
  expect(screen.queryByText(/앞에 앉은 것처럼/)).toBeNull()
  expect(screen.getByRole('button', { name: '켜기' })).toBeTruthy()
})

test('폰에서 데몬이 끊기면 마지막 값 대신 연결이 끊겼다고 보인다', () => {
  rig(daemonOf({ state: 'disconnected', screen: { enabled: true } }), { phone: true })
  expect(screen.queryByText('화면 보기 · 켜짐')).toBeNull()
  expect(screen.getByText(/Pitter 데몬에 닿지 않아요/)).toBeTruthy()
})
