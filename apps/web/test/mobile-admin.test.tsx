import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { AdminScreen } from '../src/mobile/AdminScreen.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient } from './fake-client.js'

afterEach(() => sessionStorage.clear())
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
}
const hosts = [connectedHost({ id: 'mini', name: 'Mac mini', isLocal: false })]

test('설정에서 기기 관리와 폰 접속을 열고, 뒤로 가면 설정으로 돌아온다', async () => {
  const fake = fakeClient({ hosts })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="ko">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <MobileApp store={store} who={{ kind: 'device' }} lang="ko" onLang={() => {}} renderTab={() => null} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  await press('설정')
  for (const name of ['기기 관리', '폰 접속']) {
    await press(name)
    expect(screen.getByRole('heading', { name })).toBeTruthy()
    await press('뒤로')
    expect(screen.getByRole('heading', { name: '설정' })).toBeTruthy()
  }
})

test('잠금을 풀면 폰에서 기기를 더하고 접속을 관리한다', async () => {
  const fake = fakeClient({ hosts })
  fake.client.unlock.gate.save('t')
  const store = createPitterStore(fake.client)
  const show = (kind: 'hosts' | 'remote', local = false) =>
    render(
      <I18nProvider lang="ko">
        <AdminScreen store={store} hosts={hosts} kind={kind} local={local} onBack={() => {}} />
      </I18nProvider>,
    )
  const ui = show('hosts')
  expect(screen.getByText('Mac mini')).toBeTruthy()
  await press(/원격 컴퓨터 연결/)
  expect(screen.getByRole('dialog', { name: '기기 추가' })).toBeTruthy()
  ui.unmount()
  const phones = show('remote')
  await flush()
  expect(screen.getByText('iPhone')).toBeTruthy()
  // PIN을 정하는 칸은 맥 창에만 있다.
  expect(screen.queryByText('원격 관리 잠금')).toBeNull()
  phones.unmount()
  show('remote', true)
  await flush()
  expect(screen.getByText('원격 관리 잠금')).toBeTruthy()
})
