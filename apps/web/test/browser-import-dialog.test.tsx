import { fireEvent, render, screen } from '@testing-library/react'
import { expect, onTestFinished, test } from 'vitest'
import { ImportDialog } from '../src/browser/ImportDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

test('다른 브라우저에서 고른 사이트의 쿠키와 방문 기록을 가져온다', async () => {
  const { browserCalls, client } = fakeClient()
  render(
    <I18nProvider lang="en">
      <ImportDialog api={client.browser} profiles={[{ id: 'w', name: '일' }]} into="w" onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.change(await screen.findByLabelText('Profile in that browser'), { target: { value: 'Profile 1' } })
  fireEvent.change(screen.getByLabelText('Sites to import cookies for'), { target: { value: 'some' } })
  const go = screen.getByRole('button', { name: 'Import' })
  expect(go).toHaveProperty('disabled', true)
  fireEvent.change(await screen.findByLabelText('Find a site'), { target: { value: 'git' } })
  expect(screen.queryByLabelText('linear.app')).toBeNull()
  fireEvent.click(screen.getByLabelText('github.com'))
  fireEvent.click(go)
  await screen.findByText('Imported 7 cookies. 1 could not be moved and were left out. 2 could not be decrypted.')
  screen.getByText('History: That browser is using its data. Quit it and try again.')
  expect(browserCalls).toEqual([
    'import {"source":"chrome","profile":"Profile 1","into":"w","cookies":true,"history":true,"sites":["github.com"]}',
  ])
  // Safari는 막힌 까닭과 할 일을 알린다.
  fireEvent.change(screen.getByLabelText('Browser'), { target: { value: 'safari' } })
  fireEvent.change(screen.getByLabelText('Sites to import cookies for'), { target: { value: 'some' } })
  await screen.findByText(/Full Disk Access/)
  fireEvent.change(screen.getByLabelText('Cookie file (JSON)…'), {
    target: { files: [{ text: async () => '[1]' }] },
  })
  await screen.findByText('Imported 1 cookies.')
  expect(browserCalls.at(-1)).toBe('import file [1] w')
})

test('확장 프로그램만 골라 가져오고, 추가한 것과 뺀 이유를 보인다', async () => {
  const { browserCalls, client } = fakeClient()
  const acts: unknown[] = []
  const extensions = {
    act: async (a: { do: string }) => {
      if (a.do === 'list') return { on: false, extensions: [] }
      acts.push(a)
      return { ok: true, installed: ['가'], already: 2, skipped: [{ id: 'b', name: '나', reason: '옛 형식' }] }
    },
    onNews: () => () => {},
  }
  window.pitter = { extensions } as unknown as NonNullable<typeof window.pitter>
  onTestFinished(() => void delete window.pitter)
  render(
    <I18nProvider lang="en">
      <ImportDialog api={client.browser} profiles={[{ id: 'w', name: '일' }]} into="w" onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(await screen.findByLabelText('Extensions'))
  // 확장을 쓰지 않던 프로필이면 자료가 디스크에 남는다고 알린다.
  screen.getByText(/kept on this Mac without encryption/)
  fireEvent.click(screen.getByLabelText('History'))
  fireEvent.click(screen.getByLabelText('Cookies and sign-ins'))
  fireEvent.click(screen.getByRole('button', { name: 'Import' }))
  await screen.findByText('Added extensions: 가. 2 already added.')
  screen.getByText('나: 옛 형식')
  expect(acts).toEqual([{ do: 'import', profile: 'w', source: 'chrome', from: 'Default' }])
  expect(browserCalls).toEqual([])
  fireEvent.change(screen.getByLabelText('Browser'), { target: { value: 'safari' } })
  expect(screen.queryByLabelText('Extensions')).toBeNull()
})
