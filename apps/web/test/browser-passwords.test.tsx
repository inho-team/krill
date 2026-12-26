import type { PasswordAct, PasswordList, PasswordOffer } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { PasswordBridge } from '../src/api/client.js'
import { PasswordsDialog } from '../src/browser/PasswordsDialog.js'
import { SaveLoginBar, useSaveOffer } from '../src/browser/SaveLoginBar.js'
import { I18nProvider } from '../src/i18n/index.js'

const rig = (reply: (a: PasswordAct) => unknown) => {
  const calls: PasswordAct[] = []
  let tell: (all: PasswordOffer[]) => void = () => {}
  const api = {
    act: async (a: PasswordAct) => {
      calls.push(a)
      return reply(a)
    },
    onOffers: (cb: typeof tell) => {
      tell = cb
      return () => {}
    },
    onUnfilled: () => () => {},
  } as unknown as PasswordBridge
  return { api, calls, tell: (all: PasswordOffer[]) => act(() => tell(all)) }
}
const list = (o: Partial<PasswordList> = {}): PasswordList => ({
  state: 'ready',
  logins: [{ id: 'a', origin: 'https://a.example', username: 'kim', createdAt: 1, updatedAt: 1 }],
  never: ['https://b.example'],
  prefs: { offer: true, confirmFill: false },
  check: 'touch-id',
  ...o,
})
const dialog = (api: PasswordBridge) =>
  render(
    <I18nProvider lang="ko">
      <PasswordsDialog api={api} profiles={[]} onClose={() => {}} />
    </I18nProvider>,
  )

test('does not open passwords and says so when identity verification is not completed', async () => {
  const t = rig((a) => (a.do === 'list' ? list() : { failed: 'denied' }))
  dialog(t.api)
  fireEvent.click(await screen.findByRole('button', { name: 'a.example kim 열기' }))
  expect((await screen.findByRole('alert')).textContent).toBe('본인 확인을 마치지 못했어요.')
  expect(screen.queryByLabelText('비밀번호')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'b.example 다시 묻기' }))
  expect(t.calls).toContainEqual({ do: 'askAgain', profile: 'default', origin: 'https://b.example' })
})

test('while waiting for the keychain, checks again until answered, and a file that cannot be opened can be started anew', async () => {
  vi.useFakeTimers()
  try {
    let state: PasswordList['state'] = 'locked'
    const t = rig((a) => (a.do === 'list' ? list({ state, logins: [], never: [] }) : {}))
    dialog(t.api)
    await act(() => vi.advanceTimersByTimeAsync(0))
    screen.getByText(/macOS 확인 창에 답하면/)
    state = 'broken'
    await act(() => vi.advanceTimersByTimeAsync(1000))
    state = 'ready'
    fireEvent.click(screen.getByRole('button', { name: '새로 시작' }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    screen.getByText(/아직 저장한 비밀번호가 없어요/)
    expect(t.calls).toContainEqual({ do: 'startOver', profile: 'default' })
  } finally {
    vi.useRealTimers()
  }
})

test('asks whether to save only the login of this page, and answers with the edited user name', async () => {
  const t = rig((a) => (a.do === 'offers' ? [] : { failed: 'unavailable' }))
  const failed = vi.fn()
  function Bar() {
    const offer = useSaveOffer(t.api, 'p1')
    return offer ? <SaveLoginBar key={offer.id} api={t.api} offer={offer} onFail={failed} /> : null
  }
  render(
    <I18nProvider lang="ko">
      <Bar />
    </I18nProvider>,
  )
  const offer: PasswordOffer = { id: 'o', pageId: 'p2', origin: 'https://a.example', username: 'kim', mode: 'save' }
  t.tell([offer])
  expect(screen.queryByRole('group')).toBeNull()
  t.tell([{ ...offer, pageId: 'p1' }])
  screen.getByRole('group', { name: 'a.example 비밀번호를 저장할까요?' })
  fireEvent.change(screen.getByLabelText('아이디'), { target: { value: 'lee' } })
  fireEvent.click(screen.getByRole('button', { name: '저장' }))
  expect(t.calls.at(-1)).toEqual({ do: 'answer', id: 'o', to: 'save', username: 'lee' })
  await vi.waitFor(() => expect(failed).toHaveBeenCalledWith('비밀번호를 저장하거나 읽지 못했어요.'))
  t.tell([{ ...offer, pageId: 'p1', id: 'q', mode: 'update' }])
  expect(screen.queryByRole('button', { name: '이 사이트는 묻지 않기' })).toBeNull()
})
