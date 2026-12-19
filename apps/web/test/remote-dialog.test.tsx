import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { createKrillStore } from '../src/api/store.js'
import { RemoteDialog } from '../src/chrome/RemoteDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { PhoneFitBanner } from '../src/terminal/PhoneFitBanner.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('remote dialog shows qr and revokes device', async () => {
  const fake = fakeClient()
  fake.remote.status = {
    enabled: true,
    url: 'https://mac.ts.net:47843',
    tailscale: 'ok',
    keepPhoneSize: false,
    restoreMinutes: 5,
  }
  render(
    <I18nProvider lang="en">
      <RemoteDialog remote={fake.client.remote} onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText('https://mac.ts.net:47843')).toBeTruthy()
  expect(screen.getByText('iPhone')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Add phone' }))
  await flush()
  await flush()
  expect(screen.getByRole('img', { name: 'QR code' })).toBeTruthy()
  expect(screen.getByText('ABCD2345')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove iPhone' }))
  await flush()
  expect(fake.remoteCalls).toContain('revoke:d1')
  expect(screen.queryByText('iPhone')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Keep phone size' }))
  await flush()
  expect(fake.remoteCalls).toContain('patch:{"keepPhoneSize":true}')
})

test('desktop pane shows restore when phone-fit', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createKrillStore(fake.client)
  store.start()
  await flush()
  render(
    <I18nProvider lang="en">
      <PhoneFitBanner store={store} hostId="h1" terminalId="term-1" />
    </I18nProvider>,
  )
  expect(screen.queryByText(/Phone size/)).toBeNull()
  act(() =>
    fake.emit({ v: 1, type: 'terminal.fit', hostId: 'h1', terminalId: 'term-1', mode: 'phone', cols: 40, rows: 20 }),
  )
  expect(screen.getByText('Phone size 40×20')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
  expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'terminal.restore', hostId: 'h1', terminalId: 'term-1' })
})
