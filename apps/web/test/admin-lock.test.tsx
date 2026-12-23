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

test('맞는 PIN을 넣으면 풀리고 창이 닫힌다', async () => {
  const s = await sheet()
  type('PIN', '482913')
  await press('잠금 풀기')
  expect(s.answer()).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(s.fake.client.unlock.gate.token()).toBe('unlock-token')
})

test('PIN이 틀리면 남은 횟수를, 잠기면 맥북에서 풀라고 알린다', async () => {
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

test('PIN이 없으면 맥북에서 정하라고 알린다', async () => {
  await sheet({ pinSet: false })
  expect(screen.getByText('맥북 Pitter의 폰 접속에서 원격 관리 PIN을 먼저 정해 주세요.')).toBeTruthy()
  expect(screen.queryByLabelText('PIN')).toBeNull()
})

test('접속이 끊기는 동작은 이유를 보이고 묻는다', async () => {
  const fake = fakeClient()
  show(<UnlockSheet unlock={fake.client.unlock} deviceName="iPhone" />)
  let answer: boolean | undefined
  act(() => void fake.client.unlock.gate.ask('cut').then((ok) => (answer = ok)))
  expect(screen.getByRole('dialog').textContent).toContain('맥북에서만 다시 켜거나 등록할 수 있어요')
  await press('계속하고 끊기')
  expect(answer).toBe(true)
})

test('폰에서는 잠금을 풀어야 관리 칸이 보이고, 맥 창에서는 바로 보인다', async () => {
  const { client } = fakeClient()
  const ui = show(
    <AdminGate unlock={client.unlock} local={false}>
      <p>관리</p>
    </AdminGate>,
  )
  expect(screen.queryByText('관리')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '잠금 풀고 관리하기' }))
  act(() => {
    client.unlock.gate.save('t')
    client.unlock.gate.answer(true)
  })
  await flush()
  expect(screen.getByText('관리')).toBeTruthy()
  // 시간이 지나도 쓰던 칸은 치우지 않는다(다음 요청 때 다시 묻는다).
  act(() => client.unlock.gate.clear())
  expect(screen.getByText('관리')).toBeTruthy()
  ui.unmount()
  show(
    <AdminGate unlock={client.unlock} local>
      <p>관리</p>
    </AdminGate>,
  )
  expect(screen.getByText('관리')).toBeTruthy()
})

test('맥 창에서 PIN을 두 번 같게 넣어야 정해지고, 없앨 수 있다', async () => {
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

test('맥 창에서 PIN이 잠긴 폰을 풀어 준다', async () => {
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

test('PIN을 바꿀 때, 등록한 Face ID·지문은 그대로 통한다고 알린다', async () => {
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
