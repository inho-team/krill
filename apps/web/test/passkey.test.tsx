import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { UnlockSheet } from '../src/admin/UnlockSheet.js'
import { canUsePasskey } from '../src/admin/passkey.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

afterEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
})
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
}
const button = (name: string) => screen.queryByRole('button', { name })
const USE = 'Face ID·지문으로 풀기'
const OFFER = '다음부터 Face ID·지문으로 풀기'
const buf = (s: string) => new TextEncoder().encode(s).buffer

/** Face ID·지문이 되는 브라우저. get·create가 답을 정한다. */
function biometrics(cred: { get?: () => Promise<unknown>; create?: () => Promise<unknown> } = {}) {
  class Attestation {
    getPublicKey() {}
  }
  vi.stubGlobal('PublicKeyCredential', { isUserVerifyingPlatformAuthenticatorAvailable: async () => true })
  vi.stubGlobal('AuthenticatorAttestationResponse', Attestation)
  const get = vi.fn(
    cred.get ??
      (async () => ({
        id: 'key1',
        response: { clientDataJSON: buf('c'), authenticatorData: buf('a'), signature: buf('s') },
      })),
  )
  const create = vi.fn(
    cred.create ??
      (async () => ({
        id: 'key1',
        response: {
          clientDataJSON: buf('c'),
          getAuthenticatorData: () => buf('a'),
          getPublicKey: () => buf('k'),
          getPublicKeyAlgorithm: () => -7,
        },
      })),
  )
  vi.stubGlobal('navigator', { credentials: { get, create } })
  return { get, create }
}
const cancelled = async () => {
  throw new DOMException('취소', 'NotAllowedError')
}

async function sheet(status: Partial<ReturnType<typeof fakeClient>['lock']['unlock']> = {}, fake = fakeClient()) {
  Object.assign(fake.lock.unlock, status)
  const ui = render(
    <I18nProvider lang="ko">
      <UnlockSheet unlock={fake.client.unlock} deviceName="iPhone" />
    </I18nProvider>,
  )
  let answer: boolean | undefined
  act(() => void fake.client.unlock.gate.ask('unlock').then((ok) => (answer = ok)))
  await flush()
  const pin = async () => {
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '482913' } })
    await press('잠금 풀기')
  }
  return { fake, ui, pin, answer: () => answer }
}

test('Face ID·지문을 쓸 수 없는 화면에서는 PIN만 보이고 권하지 않는다', async () => {
  expect(await canUsePasskey()).toBe(false)
  const s = await sheet({ passkey: true })
  expect(button(USE)).toBeNull()
  await s.pin()
  expect(s.answer()).toBe(true)
})

test('등록한 기기는 Face ID·지문으로 푼다', async () => {
  const { get } = biometrics()
  const s = await sheet({ passkey: true })
  await press(USE)
  expect(get).toHaveBeenCalledWith({
    publicKey: expect.objectContaining({ rpId: 'mac.example.ts.net', userVerification: 'required' }),
  })
  expect(s.fake.lock.calls).toEqual(['passkey:{"id":"key1","clientData":"Yw","authData":"YQ","signature":"cw"}'])
  expect(s.answer()).toBe(true)
  expect(s.fake.client.unlock.gate.token()).toBe('unlock-token')
})

test('누르면 기다림 없이 바로 인증을 부른다(Safari)', async () => {
  const { get } = biometrics()
  await sheet({ passkey: true })
  fireEvent.click(screen.getByRole('button', { name: USE }))
  expect(get).toHaveBeenCalledTimes(1)
  await flush()
})

test('인증을 취소하면 오류 없이 PIN을 넣을 수 있다', async () => {
  biometrics({ get: cancelled })
  const s = await sheet({ passkey: true })
  await press(USE)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(s.answer()).toBeUndefined()
  await s.pin()
  expect(s.answer()).toBe(true)
})

test('PIN이 잠겨도 Face ID·지문으로는 풀 수 있다', async () => {
  biometrics()
  const s = await sheet({ passkey: true, pinLocked: true, triesLeft: 0 })
  expect(screen.queryByLabelText('PIN')).toBeNull()
  await press(USE)
  expect(s.answer()).toBe(true)
})

test('PIN으로 풀면 한 번 권하고, 받아들이면 등록한다', async () => {
  const { create } = biometrics()
  const s = await sheet()
  await s.pin()
  expect(s.answer()).toBeUndefined()
  fireEvent.click(screen.getByRole('button', { name: OFFER }))
  expect(create).toHaveBeenCalledWith({
    publicKey: expect.objectContaining({
      attestation: 'none',
      rp: { id: 'mac.example.ts.net', name: 'Pitter' },
      authenticatorSelection: expect.objectContaining({
        authenticatorAttachment: 'platform',
        userVerification: 'required',
      }),
    }),
  })
  await flush()
  expect(s.fake.lock.calls).toEqual([
    'register:{"id":"key1","clientData":"Yw","authData":"YQ","publicKey":"aw","alg":-7}',
  ])
  expect(s.answer()).toBe(true)
})

test('거절하면 다시 권하지 않지만, 원하면 PIN을 넣을 때 골라 등록한다', async () => {
  biometrics()
  const first = await sheet()
  await first.pin()
  await press('안 쓰기')
  expect(first.answer()).toBe(true)
  first.ui.unmount()
  const second = await sheet()
  await second.pin()
  expect(second.answer()).toBe(true)
  second.ui.unmount()
  const third = await sheet()
  fireEvent.click(screen.getByRole('checkbox', { name: 'PIN으로 푼 뒤 Face ID·지문 등록' }))
  await third.pin()
  await press(OFFER)
  expect(third.fake.lock.calls).toHaveLength(1)
  expect(third.answer()).toBe(true)
})

test('등록을 취소하거나 실패해도 잠금은 이미 풀려 있다', async () => {
  biometrics({ create: cancelled })
  const s = await sheet()
  await s.pin()
  await press(OFFER)
  expect(screen.queryByRole('alert')).toBeNull()
  await press('안 쓰기')
  expect(s.answer()).toBe(true)
})

test('PIN이 잠긴 채 Face ID·지문도 실패하면 알린다', async () => {
  biometrics({ get: async () => Promise.reject(new Error('x')) })
  await sheet({ passkey: true, pinLocked: true, triesLeft: 0 })
  await press(USE)
  expect(screen.getByRole('alert').textContent).toContain('Face ID·지문으로 풀지 못했어요')
  expect(button(USE)).toBeTruthy()
})

test('이미 이 기기에 있는 패스키면 등록된 것으로 보고 닫는다', async () => {
  biometrics({ create: async () => Promise.reject(new DOMException('', 'InvalidStateError')) })
  const s = await sheet()
  await s.pin()
  await press(OFFER)
  expect(s.answer()).toBe(true)
})

test('옛 확인 함수가 아니라고 해도 새 확인 함수가 된다고 하면 쓴다(iOS Safari)', async () => {
  biometrics()
  const old = { isUserVerifyingPlatformAuthenticatorAvailable: async () => false }
  vi.stubGlobal('PublicKeyCredential', old)
  expect(await canUsePasskey()).toBe(false)
  vi.stubGlobal('PublicKeyCredential', {
    ...old,
    getClientCapabilities: async () => ({ userVerifyingPlatformAuthenticator: true }),
  })
  expect(await canUsePasskey()).toBe(true)
})
