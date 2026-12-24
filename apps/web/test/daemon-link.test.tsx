import { act, fireEvent, render, screen } from '@testing-library/react'
import type { HostSummary } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { DaemonLink } from '../src/settings/DaemonLink.js'
import { connectedHost } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

function rig(daemon?: HostSummary['daemon'], lang: 'en' | 'ko' = 'en') {
  const calls: string[] = []
  const state: { fail?: Error; hold?: Promise<void> } = {}
  const api = {
    link: async (hostId: string, code: string) => {
      calls.push(`link:${hostId}:${code}`)
      if (state.fail) throw state.fail
    },
    unlink: async (hostId: string) => {
      calls.push(`unlink:${hostId}`)
      if (state.fail) throw state.fail
    },
    update: async (hostId: string) => {
      calls.push(`update:${hostId}`)
      await state.hold
      if (state.fail) throw state.fail
    },
  }
  const view = (d?: HostSummary['daemon']) => (
    <I18nProvider lang={lang}>
      <DaemonLink host={connectedHost(d ? { daemon: d } : {})} api={api} />
    </I18nProvider>
  )
  const ui = render(view(daemon))
  return { calls, state, rerender: (d?: HostSummary['daemon']) => ui.rerender(view(d)) }
}
const type = (code: string) => fireEvent.change(screen.getByLabelText('Pairing code'), { target: { value: code } })

test('코드를 넣으면 연결하고, 붙으면 상태를 보인다', async () => {
  const { calls, rerender } = rig()
  fireEvent.click(screen.getByRole('button', { name: 'Connect Pitter daemon' }))
  expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(true)
  type('  krill-daemon://x/y ')
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  await flush()
  expect(calls).toEqual(['link:h1:krill-daemon://x/y'])
  expect(screen.queryByLabelText('Pairing code')).toBeNull()
  rerender({ state: 'connected' })
  expect(screen.getByText('Pitter terminals connected')).toBeTruthy()
})

test('실패하면 이유를 보이고 코드는 지운다', async () => {
  const { state } = rig()
  fireEvent.click(screen.getByRole('button', { name: 'Connect Pitter daemon' }))
  state.fail = new ApiFailure({ code: 'daemon_refused', message: '서버 문구' })
  type('krill-daemon://x/y')
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  await flush()
  expect(screen.getByRole('alert').textContent).toMatch(/expired/)
  expect((screen.getByLabelText('Pairing code') as HTMLInputElement).value).toBe('')
})

test('끊긴 이유를 보이고, 등록이 풀렸으면 다시 연결할 수 있다', () => {
  const { rerender } = rig({ state: 'disconnected', reason: 'unreachable' })
  expect(screen.getByText(/daemon is not reachable/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Connect Pitter daemon' })).toBeNull()
  rerender({ state: 'disconnected', reason: 'unauthorized' })
  expect(screen.getByRole('button', { name: 'Connect Pitter daemon' })).toBeTruthy()
})

test('연결 해제는 한 번 확인한 뒤 실행한다', async () => {
  const { calls } = rig({ state: 'connected' })
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
  expect(calls).toEqual([])
  expect(screen.getByText(/keep running on that device/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
  fireEvent.click(screen.getByRole('button', { name: 'Yes, disconnect' }))
  await flush()
  expect(calls).toEqual(['unlink:h1'])
})

test('업데이트 단추를 누르면 진행을 보이고 끝나면 사라진다', async () => {
  const { calls, state, rerender } = rig({ state: 'connected', update: 'available' })
  // 앱이 더 오래됐을 수도 있어 새 버전이라고 하지 않는다.
  expect(screen.getByText(/version included in this app.*open terminals keep running/i)).toBeTruthy()
  expect(screen.queryByText(/new version/i)).toBeNull()
  let finish = () => {}
  state.hold = new Promise((r) => (finish = r))
  fireEvent.click(screen.getByRole('button', { name: 'Update daemon' }))
  await flush()
  expect(calls).toEqual(['update:h1'])
  expect(screen.getByText('Updating the daemon…')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Update daemon' })).toBeNull()
  // 바뀌는 동안 연결이 잠깐 끊겨도 진행 중으로 보인다.
  rerender({ state: 'disconnected', reason: 'unreachable', update: 'updating' })
  expect(screen.getByText('Updating the daemon…')).toBeTruthy()
  expect(screen.queryByText(/not reachable/)).toBeNull()
  rerender({ state: 'connected' })
  finish()
  await flush()
  expect(screen.queryByText('Updating the daemon…')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Update daemon' })).toBeNull()
})

test('실패하면 이유와 다시 시도할 단추를 보인다', async () => {
  const { state } = rig({ state: 'connected', update: 'available' })
  state.fail = new ApiFailure({ code: 'daemon_update_failed', message: '서버 문구' })
  fireEvent.click(screen.getByRole('button', { name: 'Update daemon' }))
  await flush()
  expect(screen.getByRole('alert').textContent).toMatch(/current version is still running/)
  expect(screen.getByRole('button', { name: 'Update daemon' })).toBeTruthy()
})

test('설치가 필요한 데몬은 방법을 알린다', () => {
  rig({ state: 'connected', update: 'manual' })
  expect(screen.getByText(/daemon\.mjs install/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Update daemon' })).toBeNull()
})

test('화면 전용 기기에서는 터미널 문구를 쓰지 않는다', () => {
  const { rerender } = rig({ state: 'connected', terminals: false, screen: { enabled: false } })
  expect(screen.getByText('Pitter daemon connected')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
  expect(screen.getByText(/view this computer's screen/)).toBeTruthy()
  expect(screen.queryByText(/keep running/)).toBeNull()
  rerender({ state: 'connected' })
  expect(screen.getByText('Pitter terminals connected')).toBeTruthy()
})

// 화면 전용 기기가 볼 수 있는 모든 데몬 문구에 터미널 말이 없어야 한다.
const SCREEN_ONLY: NonNullable<HostSummary['daemon']>[] = [
  { state: 'connected', terminals: false, update: 'available' },
  { state: 'connected', terminals: false, update: 'manual' },
  { state: 'connected', terminals: false, update: 'updating' },
  { state: 'connecting', terminals: false },
  { state: 'disconnected', terminals: false, reason: 'unreachable' },
  { state: 'disconnected', terminals: false, reason: 'unauthorized' },
]
test.each(['en', 'ko'] as const)('화면 전용 기기의 모든 상태에 터미널 말이 없다(%s)', (lang) => {
  for (const daemon of SCREEN_ONLY) {
    const ui = render(
      <I18nProvider lang={lang}>
        <DaemonLink
          host={connectedHost({ daemon })}
          api={{ link: async () => undefined, unlink: async () => undefined, update: async () => undefined }}
        />
      </I18nProvider>,
    )
    expect(ui.container.textContent, JSON.stringify(daemon)).not.toMatch(/terminal|터미널/i)
    ui.unmount()
  }
})

test('화면 전용 기기의 업데이트 안내는 화면이 잠깐 끊긴다고 말한다', () => {
  rig({ state: 'connected', terminals: false, update: 'available' }, 'ko')
  expect(
    screen.getByText('이 앱에 든 버전과 달라요. 앱에 든 버전으로 바꾸면 보던 화면이 잠깐 끊겼다가 다시 이어져요.'),
  ).toBeTruthy()
})

test('앱이 더 오래됐으면 업데이트 단추 대신 앱을 업데이트하라고 한다', () => {
  rig({ state: 'connected', update: 'app_older' }, 'ko')
  expect(screen.queryByRole('button', { name: '데몬 업데이트' })).toBeNull()
  expect(screen.getByText('데몬이 이 앱에 든 버전보다 새로워요. Pitter 앱을 업데이트하세요.')).toBeTruthy()
})

test.each([
  ['daemon_update_older', '이 앱에 든 데몬이 더 오래돼서 바꾸지 않았어요. Pitter 앱을 업데이트하세요.'],
  ['daemon_update_reverted', '새 버전이 켜지지 않아 앞 버전으로 돌아갔어요.'],
  ['daemon_update_timeout', '새 버전이 켜졌는지 확인하지 못했어요. 잠시 뒤 상태를 다시 확인하세요.'],
] as const)('업데이트 실패 이유를 나눠 보인다: %s', async (code, text) => {
  const { state } = rig({ state: 'connected', update: 'available' }, 'ko')
  state.fail = new ApiFailure({ code, message: '서버 문구' })
  fireEvent.click(screen.getByRole('button', { name: '데몬 업데이트' }))
  await flush()
  expect(screen.getByRole('alert').textContent).toBe(text)
})
