import { fireEvent, render, screen } from '@testing-library/react'
import { expect, onTestFinished, test } from 'vitest'
import { ImportDialog } from '../src/browser/ImportDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

test('imports cookies and history of the chosen sites from another browser', async () => {
  const { browserCalls, client } = fakeClient()
  render(
    <I18nProvider lang="en">
      <ImportDialog api={client.browser} profiles={[{ id: 'w', name: 'Work' }]} into="w" onClose={() => {}} />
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
  // For Safari, says why it is blocked and what to do.
  fireEvent.change(screen.getByLabelText('Browser'), { target: { value: 'safari' } })
  fireEvent.change(screen.getByLabelText('Sites to import cookies for'), { target: { value: 'some' } })
  await screen.findByText(/Full Disk Access/)
  fireEvent.change(screen.getByLabelText('Cookie file (JSON)…'), {
    target: { files: [{ text: async () => '[1]' }] },
  })
  await screen.findByText('Imported 1 cookies.')
  expect(browserCalls.at(-1)).toBe('import file [1] w')
})

test('imports only extensions and shows those added and why others were left out', async () => {
  const { browserCalls, client } = fakeClient()
  const acts: unknown[] = []
  const extensions = {
    act: async (a: { do: string }) => {
      if (a.do === 'list') return { on: false, extensions: [] }
      acts.push(a)
      return { ok: true, installed: ['Alpha'], already: 2, skipped: [{ id: 'b', name: 'Beta', reason: 'old format' }] }
    },
    onNews: () => () => {},
  }
  window.pitter = { extensions } as unknown as NonNullable<typeof window.pitter>
  onTestFinished(() => void delete window.pitter)
  render(
    <I18nProvider lang="en">
      <ImportDialog api={client.browser} profiles={[{ id: 'w', name: 'Work' }]} into="w" onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(await screen.findByLabelText('Extensions'))
  // If the profile did not use extensions, says that data stays on disk.
  screen.getByText(/kept on this Mac without encryption/)
  fireEvent.click(screen.getByLabelText('History'))
  fireEvent.click(screen.getByLabelText('Cookies and sign-ins'))
  fireEvent.click(screen.getByRole('button', { name: 'Import' }))
  await screen.findByText('Added extensions: Alpha. 2 already added.')
  screen.getByText('Beta: old format')
  expect(acts).toEqual([{ do: 'import', profile: 'w', source: 'chrome', from: 'Default' }])
  expect(browserCalls).toEqual([])
  fireEvent.change(screen.getByLabelText('Browser'), { target: { value: 'safari' } })
  expect(screen.queryByLabelText('Extensions')).toBeNull()
})
