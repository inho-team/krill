import type { HostComputer as Status, HostComputerOff } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createUnlockGate, sendAdmin } from '../src/admin/unlock.js'
import { ApiFailure } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { HostComputer } from '../src/settings/HostComputer.js'
import { connectedHost } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const PAIR = 'orca pair --address 100.64.0.2 --grant-desktop-control --json'

async function rig(
  status: Status,
  { isLocal = false, off = {} as HostComputerOff, unread = undefined as Error | undefined } = {},
) {
  const state: { status: Status; fail?: Error; unread?: Error } = { status, ...(unread ? { unread } : {}) }
  const calls: string[] = []
  const did = (s: string) => {
    calls.push(s)
    if (state.fail) throw state.fail
  }
  const api = {
    status: async () => {
      if (state.unread) throw state.unread
      return state.status
    },
    enable: async (id: string, code?: string) => {
      did(`on ${id} ${code ?? '-'}`)
      return { on: true }
    },
    disable: async (id: string) => (did(`off ${id}`), (state.status = { on: false, pair: PAIR }), off),
  }
  const copied: string[] = []
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async (s: string) => void copied.push(s) } })
  render(
    <I18nProvider lang="ko">
      <HostComputer host={connectedHost({ isLocal })} api={api} />
    </I18nProvider>,
  )
  await flush()
  return { state, calls, copied }
}
const box = () => screen.getByRole('checkbox', { name: '앱 조작 허용' }) as HTMLInputElement
const press = async (el: HTMLElement) => {
  fireEvent.click(el)
  await flush()
}

test('this computer turns on and off with just the switch', async () => {
  const t = await rig({ on: false }, { isLocal: true })
  expect(box().checked).toBe(false)
  await press(box())
  expect(box().checked).toBe(true)
  await press(box())
  expect(box().checked).toBe(false)
  expect(t.calls).toEqual(['on h1 -', 'off h1'])
})

test('another device shows one line and turns on after entering the code; turning off shows the revoke command', async () => {
  const t = await rig({ on: false, pair: PAIR }, { off: { revoke: 'orca pair revoke dev1' } })
  expect(screen.queryByText(PAIR)).toBeNull()
  await press(box())
  expect(t.calls).toEqual([])
  expect(box().checked).toBe(false)
  expect(screen.getByText(PAIR)).toBeTruthy()
  await press(screen.getByRole('button', { name: '복사' }))
  expect(t.copied).toEqual([PAIR])
  const connect = screen.getByRole('button', { name: '켜기' }) as HTMLButtonElement
  expect(connect.disabled).toBe(true)
  const code = screen.getByLabelText('페어링 코드') as HTMLInputElement
  expect(code.type).toBe('password')
  fireEvent.change(code, { target: { value: '{"code":"orca://pair?x"}' } })
  await press(connect)
  expect(t.calls).toEqual(['on h1 {"code":"orca://pair?x"}'])
  expect(box().checked).toBe(true)
  expect(screen.queryByLabelText('페어링 코드')).toBeNull()
  await press(box())
  expect(screen.getByText('orca pair revoke dev1')).toBeTruthy()
})

test('when it does not turn on, shows the reason in UI text and clears the code field', async () => {
  const t = await rig({ on: false, pair: PAIR })
  t.state.fail = new ApiFailure({ code: 'computer_wrong_host', message: 'x' })
  await press(box())
  fireEvent.change(screen.getByLabelText('페어링 코드'), { target: { value: 'orca://pair?x' } })
  await press(screen.getByRole('button', { name: '켜기' }))
  expect(screen.getByRole('alert').textContent).toContain('다른 기기')
  expect((screen.getByLabelText('페어링 코드') as HTMLInputElement).value).toBe('')
  expect(box().checked).toBe(false)
})

test('says so when a permission is missing or it is unavailable', async () => {
  await rig({ on: true, missing: ['accessibility', 'screenshots'] })
  expect(screen.getByText(/손쉬운 사용, 화면 기록/).textContent).toContain('orca computer permissions')
})

test('when it is on but unreachable, shows the reason', async () => {
  await rig({ on: true, error: 'The control connection was revoked.' })
  expect(box().checked).toBe(true)
  expect(screen.getByText(/The control connection was revoked/)).toBeTruthy()
})

/** The error from cancelling in the unlock dialog. */
async function declined(): Promise<Error> {
  const gate = { ...createUnlockGate(sessionStorage), ask: async () => false }
  return sendAdmin(gate, async () => {
    throw new ApiFailure({ code: 'locked', message: 'Locked.' })
  }).then(
    () => expect.unreachable(),
    (e: Error) => e,
  )
}

test('cancelling the unlock shows no error, and pressing reads again', async () => {
  const t = await rig({ on: true }, { unread: await declined() })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box().checked).toBe(false)
  delete t.state.unread
  await press(box())
  // Does not turn it on or off without knowing the state.
  expect(t.calls).toEqual([])
  expect(box().checked).toBe(true)
  t.state.fail = await declined()
  await press(box())
  expect(t.calls).toEqual(['off h1'])
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box().checked).toBe(true)
})
