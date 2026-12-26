import { fileURLToPath } from 'node:url'
import type { MailAccount, MailPage } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { startFakeImap } from '../../mail/test/fake-imap.js'
import { connect, pair, start } from './external-fixture.js'
import { screen } from './helpers.js'

const cleaner = {
  worker: fileURLToPath(new URL('../../mail/src/clean-worker.ts', import.meta.url)),
  execArgv: ['--import', 'tsx'],
}

test('the desktop window reads mail and hears of changes, a paired phone gets neither', async () => {
  const imap = await startFakeImap([{ uid: 1, at: new Date(), subject: 'Hello' }])
  onTestFinished(() => imap.stop())
  const t = await start('ok', undefined, { mail: { cleaner, endpoints: { gmail: imap.endpoint } } })
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, ext)
  const phone = await connect(`ws://127.0.0.1:${port}/api/v1/ws`, { origin: ext, cookie })
  if (!('ws' in phone)) throw new Error('The phone could not connect.')
  const heard: string[] = []
  phone.ws.on('message', (raw) => heard.push(String(raw)))
  const window = await screen(t.server.url)

  const input = {
    provider: 'gmail',
    address: 'me@example.com',
    password: 'app-pass',
    label: 'Home',
    color: '#112233',
  }
  const made = await t.local('/api/v1/mail/accounts', { method: 'POST', body: JSON.stringify(input) })
  expect(made.status).toBe(200)
  const { id } = (await made.json()) as MailAccount
  await vi.waitFor(async () => {
    const page = (await (await t.local('/api/v1/mail/messages')).json()) as MailPage
    expect(page.rows).toMatchObject([{ subject: 'Hello', accountId: id }])
  })
  await vi.waitFor(() => expect(window.ofType('mail.changed').length).toBeGreaterThan(0))
  expect((await fetch(`${t.server.url}/api/v1/mail/accounts`)).status).toBe(401)

  const asPhone = (path: string, init: RequestInit = {}) =>
    fetch(`${ext}/api/v1${path}`, { ...init, headers: { cookie, origin: ext, 'content-type': 'application/json' } })
  expect((await asPhone('/hosts')).status).toBe(200)
  expect((await asPhone('/mail/accounts')).status).toBe(404)
  expect((await asPhone('/mail/messages')).status).toBe(404)
  expect((await asPhone('/mail/search?q=Hello')).status).toBe(404)
  expect((await asPhone('/mail/accounts', { method: 'POST', body: JSON.stringify(input) })).status).toBe(404)
  // The answer to a bad message proves that the phone would have heard earlier news.
  phone.ws.send('{}')
  await vi.waitFor(() => expect(heard.length).toBeGreaterThan(0))
  expect(heard.join()).not.toContain('mail.changed')
  phone.ws.close()
  window.ws.close()
  expect(imap.violations).toEqual([])
})
