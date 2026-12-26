import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

test('첫 화면에서 폰 접속을 열고 유일한 담당자와 워크트리 없이 채널을 만든다', async () => {
  const { client } = fakeClient()
  await client.teams.createMember({ name: 'Pitter', engine: 'codex' })
  const store = createPitterStore(client)
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  const heading = await screen.findByText('무엇부터 할까요?')
  const start = within(heading.parentElement!)
  fireEvent.click(start.getByRole('button', { name: '폰 접속' }))
  const phone = await screen.findByRole('dialog', { name: '폰 접속' })
  fireEvent.click(within(phone).getByRole('button', { name: '닫기' }))
  fireEvent.click(start.getByRole('button', { name: '채널 만들기' }))
  const dialog = within(screen.getByRole('dialog', { name: '채널 만들기' }))
  const save = dialog.getByRole('button', { name: '저장' })
  expect(save.hasAttribute('disabled')).toBe(true)
  const member = dialog.getByRole('checkbox', { name: /Pitter/ }) as HTMLInputElement
  expect(member.checked).toBe(true)
  expect(dialog.getByRole('button', { name: /^Pitter.*담당자$/ })).toBeTruthy()
  fireEvent.change(dialog.getByLabelText('채널 이름'), { target: { value: '검수' } })
  expect(save.hasAttribute('disabled')).toBe(false)
  fireEvent.click(member)
  expect(save.hasAttribute('disabled')).toBe(true)
  fireEvent.click(member)
  fireEvent.click(save)
  expect(await screen.findByRole('button', { name: '# 검수' })).toBeTruthy()
  expect(heading.isConnected).toBe(false)
})
