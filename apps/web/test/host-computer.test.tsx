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

test('이 컴퓨터는 스위치만으로 켜고 끈다', async () => {
  const t = await rig({ on: false }, { isLocal: true })
  expect(box().checked).toBe(false)
  await press(box())
  expect(box().checked).toBe(true)
  await press(box())
  expect(box().checked).toBe(false)
  expect(t.calls).toEqual(['on h1 -', 'off h1'])
})

test('다른 기기는 한 줄을 보이고 코드를 넣어야 켜진다. 끄면 해제 명령을 보인다', async () => {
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

test('켜지지 않으면 이유를 화면 말로 보이고 코드 칸을 비운다', async () => {
  const t = await rig({ on: false, pair: PAIR })
  t.state.fail = new ApiFailure({ code: 'computer_wrong_host', message: 'x' })
  await press(box())
  fireEvent.change(screen.getByLabelText('페어링 코드'), { target: { value: 'orca://pair?x' } })
  await press(screen.getByRole('button', { name: '켜기' }))
  expect(screen.getByRole('alert').textContent).toContain('다른 기기')
  expect((screen.getByLabelText('페어링 코드') as HTMLInputElement).value).toBe('')
  expect(box().checked).toBe(false)
})

test('권한이 빠졌거나 쓸 수 없으면 알린다', async () => {
  await rig({ on: true, missing: ['accessibility', 'screenshots'] })
  expect(screen.getByText(/손쉬운 사용, 화면 기록/).textContent).toContain('orca computer permissions')
})

test('켜져 있지만 닿지 않으면 이유를 보인다', async () => {
  await rig({ on: true, error: '조작 연결이 해제됐다.' })
  expect(box().checked).toBe(true)
  expect(screen.getByText(/조작 연결이 해제됐다/)).toBeTruthy()
})

/** 잠금 창에서 취소한 오류. */
async function declined(): Promise<Error> {
  const gate = { ...createUnlockGate(sessionStorage), ask: async () => false }
  return sendAdmin(gate, async () => {
    throw new ApiFailure({ code: 'locked', message: '잠겼다.' })
  }).then(
    () => expect.unreachable(),
    (e: Error) => e,
  )
}

test('잠금 풀기를 취소하면 오류를 보이지 않고, 누르면 다시 읽는다', async () => {
  const t = await rig({ on: true }, { unread: await declined() })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box().checked).toBe(false)
  delete t.state.unread
  await press(box())
  // 상태를 모른 채 켜거나 끄지 않는다.
  expect(t.calls).toEqual([])
  expect(box().checked).toBe(true)
  t.state.fail = await declined()
  await press(box())
  expect(t.calls).toEqual(['off h1'])
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box().checked).toBe(true)
})
