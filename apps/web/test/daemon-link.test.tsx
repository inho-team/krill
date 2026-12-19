import { act, fireEvent, render, screen } from '@testing-library/react'
import type { HostSummary } from '@krill/protocol'
import { expect, test } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { DaemonLink } from '../src/settings/DaemonLink.js'
import { connectedHost } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

function rig(daemon?: HostSummary['daemon']) {
  const calls: string[] = []
  const state: { fail?: Error } = {}
  const api = {
    link: async (hostId: string, code: string) => {
      calls.push(`link:${hostId}:${code}`)
      if (state.fail) throw state.fail
    },
    unlink: async (hostId: string) => {
      calls.push(`unlink:${hostId}`)
      if (state.fail) throw state.fail
    },
  }
  const view = (d?: HostSummary['daemon']) => (
    <I18nProvider lang="en">
      <DaemonLink host={connectedHost(d ? { daemon: d } : {})} api={api} />
    </I18nProvider>
  )
  const ui = render(view(daemon))
  return { calls, state, rerender: (d?: HostSummary['daemon']) => ui.rerender(view(d)) }
}
const type = (code: string) => fireEvent.change(screen.getByLabelText('Pairing code'), { target: { value: code } })

test('코드를 넣으면 연결하고, 붙으면 상태를 보인다', async () => {
  const { calls, rerender } = rig()
  fireEvent.click(screen.getByRole('button', { name: 'Connect krill terminals' }))
  expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(true)
  type('  krill-daemon://x/y ')
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  await flush()
  expect(calls).toEqual(['link:h1:krill-daemon://x/y'])
  expect(screen.queryByLabelText('Pairing code')).toBeNull()
  rerender({ state: 'connected' })
  expect(screen.getByText('krill terminals connected')).toBeTruthy()
})

test('실패하면 이유를 보이고 코드는 지운다', async () => {
  const { state } = rig()
  fireEvent.click(screen.getByRole('button', { name: 'Connect krill terminals' }))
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
  expect(screen.queryByRole('button', { name: 'Connect krill terminals' })).toBeNull()
  rerender({ state: 'disconnected', reason: 'unauthorized' })
  expect(screen.getByRole('button', { name: 'Connect krill terminals' })).toBeTruthy()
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
