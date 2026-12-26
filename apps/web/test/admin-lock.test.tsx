import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { AdminGate } from '../src/admin/AdminGate.js'
import { AdminLockSection } from '../src/admin/AdminLockSection.js'
import { UnlockSheet } from '../src/admin/UnlockSheet.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

afterEach(() => sessionStorage.clear())
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const show = (ui: React.ReactNode) => render(<I18nProvider lang="ko">{ui}</I18nProvider>)
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
}

async function sheet(status?: Partial<ReturnType<typeof fakeClient>['lock']['unlock']>) {
  const fake = fakeClient()
  Object.assign(fake.lock.unlock, status)
  show(<UnlockSheet unlock={fake.client.unlock} deviceName="iPhone" />)
  expect(screen.queryByRole('dialog')).toBeNull()
  let answer: boolean | undefined
  act(() => void fake.client.unlock.gate.ask('unlock').then((ok) => (answer = ok)))
  await flush()
  return { fake, answer: () => answer }
}

test('the right PIN unlocks and closes the dialog', async () => {
  const s = await sheet()
  type('PIN', '482913')
  await press('잠금 풀기')
  expect(s.answer()).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(s.fake.client.unlock.gate.token()).toBe('unlock-token')
})

test('a wrong PIN shows the attempts left, and a lockout says to unlock on the local Mac', async () => {
  const s = await sheet({ triesLeft: 2 })
  type('PIN', '000000')
  await press('잠금 풀기')
  expect(screen.getByRole('alert').textContent).toBe('PIN이 맞지 않아요. 1번 더 틀리면 잠겨요.')
  expect((screen.getByLabelText('PIN') as HTMLInputElement).value).toBe('')
  type('PIN', '000000')
  await press('잠금 풀기')
  expect(screen.getByText('PIN이 잠겼어요. 맥북 Pitter의 폰 접속에서 풀어 주세요.')).toBeTruthy()
  expect(screen.queryByLabelText('PIN')).toBeNull()
  await press('취소')
  expect(s.answer()).toBe(false)
})

test('without a PIN, says to set one on the local Mac', async () => {
  await sheet({ pinSet: false })
  expect(screen.getByText('맥북 Pitter의 폰 접속에서 원격 관리 PIN을 먼저 정해 주세요.')).toBeTruthy()
  expect(screen.queryByLabelText('PIN')).toBeNull()
})

test('an action that drops the connection shows the reason and asks', async () => {
  const fake = fakeClient()
  show(<UnlockSheet unlock={fake.client.unlock} deviceName="iPhone" />)
  let answer: boolean | undefined
  act(() => void fake.client.unlock.gate.ask('cut').then((ok) => (answer = ok)))
  expect(screen.getByRole('dialog').textContent).toContain('맥북에서만 다시 켜거나 등록할 수 있어요')
  await press('계속하고 끊기')
  expect(answer).toBe(true)
})

test('on a phone the admin section appears after unlocking, and in the Mac window right away', async () => {
  const { client } = fakeClient()
  const ui = show(
    <AdminGate unlock={client.unlock} local={false}>
      <p>Admin section</p>
    </AdminGate>,
  )
  expect(screen.queryByText('Admin section')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '잠금 풀고 관리하기' }))
  act(() => {
    client.unlock.gate.save('t')
    client.unlock.gate.answer(true)
  })
  await flush()
  expect(screen.getByText('Admin section')).toBeTruthy()
  // Does not remove the section in use when time runs out (asks again on the next request).
  act(() => client.unlock.gate.clear())
  expect(screen.getByText('Admin section')).toBeTruthy()
  ui.unmount()
  show(
    <AdminGate unlock={client.unlock} local>
      <p>Admin section</p>
    </AdminGate>,
  )
  expect(screen.getByText('Admin section')).toBeTruthy()
})

test('in the Mac window the PIN must be entered twice the same to be set, and can be removed', async () => {
  const fake = fakeClient()
  fake.lock.admin.pinSet = false
  show(<AdminLockSection api={fake.client.adminLock} names={{}} />)
  await flush()
  await press('PIN 정하기')
  type('새 PIN', '12345')
  type('새 PIN 다시', '12345')
  expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true)
  type('새 PIN', '482913')
  type('새 PIN 다시', '482914')
  await press('저장')
  expect(screen.getByRole('alert').textContent).toBe('두 PIN이 달라요.')
  expect(fake.lock.calls).toEqual([])
  type('새 PIN 다시', '482913')
  await press('저장')
  expect(fake.lock.calls).toEqual(['setPin:482913'])
  expect(screen.getByText('PIN을 정했어요. 폰과 태블릿에서 PIN으로 풀고 관리할 수 있어요.')).toBeTruthy()
  await press('PIN 없애기')
  await press('없애기')
  expect(fake.lock.calls.at(-1)).toBe('clearPin')
})

test('the Mac window unlocks a phone whose PIN is locked out', async () => {
  const fake = fakeClient()
  fake.lock.admin.devices = [
    { id: 'd1', pinLocked: true, passkeys: 0 },
    { id: 'd2', pinLocked: false, passkeys: 0 },
  ]
  show(<AdminLockSection api={fake.client.adminLock} names={{ d1: 'iPhone', d2: 'iPad' }} />)
  await flush()
  expect(screen.getByText('iPhone의 PIN이 잠겼어요.')).toBeTruthy()
  expect(screen.queryByText(/iPad/)).toBeNull()
  await press('풀기')
  expect(fake.lock.calls).toEqual(['reset:d1'])
  expect(screen.queryByText('iPhone의 PIN이 잠겼어요.')).toBeNull()
})

test('changing the PIN says that registered Face ID and fingerprint keep working', async () => {
  const fake = fakeClient()
  const NOTE = /PIN을 바꿔도 등록한 Face ID·지문은 그대로 통해요/
  fake.lock.admin = { pinSet: true, devices: [{ id: 'd1', pinLocked: false, passkeys: 0 }] }
  const ui = show(<AdminLockSection api={fake.client.adminLock} names={{}} />)
  await flush()
  await press('PIN 바꾸기')
  expect(screen.queryByText(NOTE)).toBeNull()
  ui.unmount()
  fake.lock.admin = { pinSet: true, devices: [{ id: 'd1', pinLocked: false, passkeys: 1 }] }
  show(<AdminLockSection api={fake.client.adminLock} names={{}} />)
  await flush()
  await press('PIN 바꾸기')
  expect(screen.getByText(NOTE)).toBeTruthy()
})
