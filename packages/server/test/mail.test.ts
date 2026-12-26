import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MailAccount, MailBody, MailPage, MailSearchResult } from '@pitter/protocol'
import { Hono } from 'hono'
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import {
  startFakeImap,
  text,
  type FakeImap,
  type FakeImapOptions,
  type FakeMessage,
} from '../../mail/test/fake-imap.js'
import { MailDb } from '../src/mail/mail-db.js'
import { mountMailRoutes } from '../src/mail/mail-routes.js'
import { MailService, type MailOptions } from '../src/mail/mail.js'
import type { SecretBox } from '../src/shared/secret-box.js'
import { openStore } from '../src/storage/store.js'

const PASSWORD = 'app-pass'
const DAY = 86_400_000
const now = Date.now()
const box: SecretBox = {
  seal: async (t) => Buffer.from(Buffer.from(t).map((b) => b ^ 90)),
  open: async (d) => Buffer.from(d.map((b) => b ^ 90)).toString(),
}
const cleaner = {
  worker: fileURLToPath(new URL('../../mail/src/clean-worker.ts', import.meta.url)),
  execArgv: ['--import', 'tsx'],
  timeoutMs: 30_000,
}
const times = { settleMs: 5, retryMs: 20, retryMaxMs: 40, pollMs: 60_000 }
const servers: FakeImap[] = []
const wait = <T>(fn: () => T | Promise<T>) => vi.waitFor(fn, { timeout: 10_000, interval: 20 })

const message = (uid: number, more: Partial<FakeMessage> = {}): FakeMessage => ({
  uid,
  at: new Date(now - DAY + uid * 1000),
  subject: `Mail ${uid}`,
  ...more,
})
async function imap(messages: FakeMessage[], options?: FakeImapOptions) {
  const server = await startFakeImap(messages, options)
  servers.push(server)
  onTestFinished(() => server.stop())
  return server
}
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-mail-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function service(endpoints: MailOptions['endpoints'], more: Partial<MailOptions> = {}, dir = folder()) {
  const store = openStore(dir)
  const logs: string[] = []
  const mail = new MailService({
    store,
    box,
    dataDir: dir,
    cleaner,
    times,
    log: (l) => logs.push(l),
    ...(endpoints ? { endpoints } : {}),
    ...more,
  })
  const app = new Hono()
  mountMailRoutes(app, mail)
  let open = true
  const stop = () => {
    if (!open) return
    open = false
    mail.close()
    store.close()
  }
  onTestFinished(stop)
  const call = async <T>(path: string, method = 'GET', body?: object) => {
    const r = await app.request(`/api/v1/mail${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: r.status, headers: r.headers, body: (await r.json()) as T }
  }
  const add = (provider: 'gmail' | 'naver' = 'gmail', password = PASSWORD) =>
    call<MailAccount>('/accounts', 'POST', {
      provider,
      address: `me@${provider}.example.com`,
      password,
      label: provider,
      color: '#112233',
    })
  const ready = (id: string) =>
    wait(async () => {
      const a = mail.list().find((x) => x.id === id)
      expect(a).toMatchObject({ state: 'ready', syncing: false })
    })
  const subjects = () => mail.page().rows.map((r) => r.subject)
  return { mail, app, call, add, ready, subjects, dir, logs, stop }
}

// Whatever a test does, no mailbox may ever be changed.
afterEach(() => {
  for (const s of servers.splice(0)) expect(s.violations).toEqual([])
})

describe('accounts', () => {
  test('are saved only after signing in, and never show or store the password', async () => {
    const gmail = await imap([message(1)])
    const s = service({ gmail: gmail.endpoint })
    const wrong = await s.add('gmail', 'wrong-pass')
    expect(wrong).toMatchObject({ status: 502, body: { code: 'mail_failed', failure: 'auth' } })
    expect(s.mail.list()).toEqual([])

    // Services show the password in groups of four.
    const added = await s.add('gmail', 'app- pass')
    expect(added).toMatchObject({ status: 200, body: { address: 'me@gmail.example.com', temporary: false } })
    expect(added.headers.get('cache-control')).toBe('no-store')
    await s.ready(added.body.id)
    expect((await s.add('gmail')).status).toBe(409)
    expect(await s.call('/accounts', 'POST', { provider: 'other', password: 'leak-me' })).toMatchObject({
      status: 400,
      body: { message: expect.not.stringContaining('leak-me') as string },
    })
    expect(JSON.stringify([added.body, (await s.call('/accounts')).body, s.logs])).not.toContain(PASSWORD)
    expect(s.logs.join()).not.toMatch(/example\.com|Mail 1/)
    s.stop()
    for (const f of readdirSync(s.dir)) expect(readFileSync(join(s.dir, f)).includes(PASSWORD)).toBe(false)
  })

  test('come back after a restart, and removing one leaves nothing of it', async () => {
    const gmail = await imap([message(1, { subject: 'Secret plan' })])
    const naver = await imap([message(2)])
    const endpoints = { gmail: gmail.endpoint, naver: naver.endpoint }
    const first = service(endpoints)
    const a = (await first.add('gmail')).body
    const b = (await first.add('naver')).body
    await first.ready(a.id)
    await first.ready(b.id)
    first.stop()

    const second = service(endpoints, {}, first.dir)
    second.mail.start()
    // The saved list is there before the service answers.
    expect(second.subjects()).toEqual(['Mail 2', 'Secret plan'])
    await second.ready(a.id)
    expect((await second.call(`/accounts/${a.id}`, 'DELETE')).status).toBe(200)
    expect(second.subjects()).toEqual(['Mail 2'])
    expect((await second.call(`/messages?account=${a.id}`)).status).toBe(404)
    await wait(() => expect(gmail.connections()).toBe(0))
    // Checked while the app still runs, so the write-ahead log of mail.db counts too.
    const sealed = Buffer.from(await box.seal(PASSWORD)).toString('base64')
    for (const f of readdirSync(first.dir)) {
      const data = readFileSync(join(first.dir, f))
      for (const trace of ['Secret plan', a.id, 'me@gmail.example.com']) expect(data.includes(trace), f).toBe(false)
      // Both accounts have the same password here. Only the one that was kept may still have it.
      expect(data.toString('latin1').split(sealed).length - 1, f).toBe(f === 'pitter.db' ? 1 : 0)
    }
    second.stop()
    const store = openStore(first.dir)
    onTestFinished(() => store.close())
    expect(store.mailAccounts.list().map((x) => x.id)).toEqual([b.id])
    expect(store.mailSecrets.list().map((x) => x.id)).toEqual([b.id])
  })

  test('without a keychain keep the password in memory only', async () => {
    const gmail = await imap([message(1)])
    const first = service({ gmail: gmail.endpoint }, { box: undefined })
    const a = (await first.add()).body
    expect(a.temporary).toBe(true)
    await first.ready(a.id)
    first.stop()
    for (const f of readdirSync(first.dir)) expect(readFileSync(join(first.dir, f)).includes(PASSWORD)).toBe(false)
    const second = service({ gmail: gmail.endpoint }, { box: undefined }, first.dir)
    second.mail.start()
    await wait(() => expect(second.mail.list()[0]).toMatchObject({ state: 'auth_failed', failure: 'secret' }))
    const patched = await second.call(`/accounts/${a.id}`, 'PATCH', { password: PASSWORD, label: 'Home' })
    expect(patched).toMatchObject({ status: 200, body: { label: 'Home' } })
    await second.ready(a.id)
  })
})

describe('the list', () => {
  test('joins accounts by time and continues without gaps when new mail arrives', async () => {
    const gmail = await imap(Array.from({ length: 70 }, (_, i) => message(i * 2 + 1)))
    const naver = await imap(Array.from({ length: 50 }, (_, i) => message(i * 2 + 2)))
    const s = service({ gmail: gmail.endpoint, naver: naver.endpoint })
    const a = (await s.add('gmail')).body
    await s.ready(a.id)
    await s.ready((await s.add('naver')).body.id)
    const first = (await s.call<MailPage>('/messages')).body
    expect(first.rows).toHaveLength(50)
    gmail.add(message(500))
    await gmailSeen()
    const rest: MailPage[] = [first]
    while (rest.at(-1)!.next) rest.push((await s.call<MailPage>(`/messages?before=${rest.at(-1)!.next}`)).body)
    const got = rest.flatMap((p) => p.rows)
    expect(new Set(got.map((r) => r.id)).size).toBe(120)
    expect(got.map((r) => r.at)).toEqual(got.map((r) => r.at).sort((x, y) => y - x))
    expect((await s.call<MailPage>(`/messages?account=${a.id}`)).body.rows.every((r) => r.accountId === a.id)).toBe(
      true,
    )
    expect((await s.call('/messages?before=nonsense')).status).toBe(400)

    // The fake tells idle listeners only; a restart looks again at once.
    async function gmailSeen() {
      s.mail.wake()
      await wait(() => expect(s.subjects()[0]).toBe('Mail 500'))
    }
  })

  test('follows mail that is read, removed or too old, and starts over after renumbering', async () => {
    const gmail = await imap([
      message(1, { at: new Date(now - 91 * DAY - 1000) }),
      message(2, { unread: true }),
      message(3),
    ])
    const s = service({ gmail: gmail.endpoint }, { times: { ...times, pollMs: 30 } })
    await s.ready((await s.add()).body.id)
    expect(s.subjects()).toEqual(['Mail 3', 'Mail 2'])
    expect(s.mail.page().rows[1]!.unread).toBe(true)
    gmail.box.messages.find((m) => m.uid === 2)!.unread = false
    gmail.remove(3)
    await wait(() => expect(s.mail.page().rows).toMatchObject([{ subject: 'Mail 2', unread: false }]))
    const old = s.mail.page().rows[0]!.id
    gmail.box.validity = 8
    gmail.box.messages = [message(2, { subject: 'Another' })]
    gmail.drop()
    await wait(() => expect(s.subjects()).toEqual(['Another']))
    // The old address must not open the message that now has the same number.
    expect((await s.call(`/messages/${old}`)).status).toBe(404)
  })
})

describe('connections', () => {
  test('a refused password is not tried again and does not stop the other account', async () => {
    const gmail = await imap([message(1)])
    const naver = await imap([message(2)])
    const s = service({ gmail: gmail.endpoint, naver: naver.endpoint })
    const a = (await s.add('gmail')).body
    await s.ready(a.id)
    await s.ready((await s.add('naver')).body.id)
    gmail.options.password = 'changed'
    const before = gmail.logins()
    gmail.drop()
    await wait(() => expect(s.mail.list()[0]).toMatchObject({ state: 'auth_failed', failure: 'auth' }))
    s.mail.wake()
    await new Promise((r) => setTimeout(r, 200))
    expect(gmail.logins()).toBe(before + 1)
    await wait(() => expect(s.mail.list()[1]!.state).toBe('ready'))
    expect(s.subjects()).toEqual(['Mail 2', 'Mail 1'])

    const found = (await s.call<MailSearchResult>('/search?q=Mail')).body
    expect(found.rows.map((r) => r.subject)).toEqual(['Mail 2'])
    expect(found.failed).toEqual([{ accountId: a.id, failure: 'auth' }])
    const fixed = await s.call(`/accounts/${a.id}`, 'PATCH', { password: 'changed' })
    expect(fixed.status).toBe(200)
    await s.ready(a.id)
  })

  test('comes back after the connection drops, and stops trying when closed', async () => {
    const gmail = await imap([message(1)])
    const s = service({ gmail: gmail.endpoint })
    await s.ready((await s.add()).body.id)
    gmail.options.refusal = 'UNAVAILABLE'
    gmail.drop()
    await wait(() => expect(s.mail.list()[0]).toMatchObject({ state: 'offline', failure: 'lost' }))
    expect(s.subjects()).toEqual(['Mail 1'])
    delete gmail.options.refusal
    await s.ready(s.mail.list()[0]!.id)
    s.stop()
    await wait(() => expect(gmail.connections()).toBe(0))
    const logins = gmail.logins()
    await new Promise((r) => setTimeout(r, 200))
    expect(gmail.logins()).toBe(logins)
  })

  test('late answers do not bring back a removed account', async () => {
    const gmail = await imap(Array.from({ length: 900 }, (_, i) => message(i + 1)))
    const s = service({ gmail: gmail.endpoint })
    const a = (await s.add()).body
    s.mail.remove(a.id)
    await wait(() => expect(gmail.connections()).toBe(0))
    s.stop()
    const db = new MailDb(join(s.dir, 'mail.db'))
    expect(db.page(10)).toEqual([])
    db.close()
  })

  test('one account that never answers a search does not hold up the result', async () => {
    const gmail = await imap([message(1)])
    const naver = await imap([message(2)], { hangSearch: true })
    const s = service({ gmail: gmail.endpoint, naver: naver.endpoint }, { searchMs: 300 })
    await s.ready((await s.add('gmail')).body.id)
    const b = (await s.add('naver')).body
    await s.ready(b.id)
    const found = (await s.call<MailSearchResult>('/search?q=Mail')).body
    expect(found).toMatchObject({ rows: [{ subject: 'Mail 1' }], failed: [{ accountId: b.id, failure: 'timeout' }] })
    // Listing works again on a fresh connection.
    await s.ready(b.id)
    expect((await s.call(`/search?q=${'x'.repeat(201)}`)).status).toBe(400)
  })
})

describe('a message', () => {
  const body: FakeMessage['body'] = {
    multipart: 'mixed',
    children: [
      text('<script>x</script><b>hi</b><img src="https://i.example.com/a.png">', 'text/html'),
      { type: 'text/html', name: '../../\u202egpj.exe', disposition: 'attachment', body: Buffer.from('<b>file</b>') },
    ],
  }
  test('is shown cleaned, stays unread, and its files are only saved', async () => {
    const gmail = await imap([message(1, { unread: true, body })])
    const s = service({ gmail: gmail.endpoint })
    await s.ready((await s.add()).body.id)
    const id = s.mail.page().rows[0]!.id
    const opened = (await s.call<MailBody>(`/messages/${id}`)).body
    expect(opened).toMatchObject({
      html: '<b>hi</b><img />',
      blockedImages: 1,
      truncated: false,
      row: { id, unread: true },
    })
    const asked = gmail.commands.length
    expect((await s.call<MailBody>(`/messages/${id}`)).body).toEqual(opened)
    expect(gmail.commands.length).toBe(asked)
    // Seeing the images of a message is asked for each time.
    expect((await s.call<MailBody>(`/messages/${id}?images=1`)).body.html).toContain('https://i.example.com/a.png')
    expect((await s.call<MailBody>(`/messages/${id}`)).body.blockedImages).toBe(1)

    const file = await s.app.request(`/api/v1/mail/messages/${id}/attachments/${opened.attachments[0]!.part}`)
    expect(await file.text()).toBe('<b>file</b>')
    expect(file.headers.get('content-type')).toBe('application/octet-stream')
    expect(file.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''gpj.exe")
    expect(file.headers.get('x-content-type-options')).toBe('nosniff')
    expect(file.headers.get('cache-control')).toBe('no-store')
    for (const bad of ['1', '9']) expect((await s.call(`/messages/${id}/attachments/${bad}`)).status).toBe(404)
    expect((await s.call(`/messages/${id}/attachments/HEADER`)).status).toBe(400)
    expect((await s.call('/messages/nonsense')).status).toBe(404)
    expect(gmail.box.messages[0]!.unread).toBe(true)
  })

  test('a canceled or broken download does not stop the account', async () => {
    const file = { type: 'application/zip', name: 'a.zip', disposition: 'attachment', body: Buffer.alloc(3_000_000, 1) }
    const gmail = await imap([message(1, { body: { multipart: 'mixed', children: [text('hi'), file] } }), message(2)], {
      bodyMs: 10,
    })
    const s = service({ gmail: gmail.endpoint })
    const account = (await s.add()).body.id
    await s.ready(account)
    const id = s.mail.page().rows.find((r) => r.attachments)!.id
    const other = s.mail.page().rows.find((r) => !r.attachments)!.id
    const at = `/api/v1/mail/messages/${id}/attachments/2`
    const canceled = (await s.app.request(at)).body!.getReader()
    await canceled.read()
    await canceled.cancel()
    expect((await s.call<MailBody>(`/messages/${other}`)).status).toBe(200)
    expect((await (await s.app.request(at)).arrayBuffer()).byteLength).toBe(3_000_000)
    expect(gmail.logins()).toBe(2)

    const broken = (await s.app.request(at)).body!.getReader()
    await broken.read()
    gmail.drop()
    await expect(
      (async () => {
        while (!(await broken.read()).done);
      })(),
    ).rejects.toThrow()
    // It connects again by itself.
    await wait(() => expect(gmail.logins()).toBe(3))
    await s.ready(account)
    expect((await (await s.app.request(at)).arrayBuffer()).byteLength).toBe(3_000_000)
  })

  test('texts are not written to the disk', async () => {
    const gmail = await imap([message(1, { body: text('only-in-memory') })])
    const s = service({ gmail: gmail.endpoint })
    await s.ready((await s.add()).body.id)
    const opened = await s.call<MailBody>(`/messages/${s.mail.page().rows[0]!.id}`)
    expect(opened.body.html).toContain('only-in-memory')
    s.stop()
    for (const f of readdirSync(s.dir)) expect(readFileSync(join(s.dir, f)).includes('only-in-memory')).toBe(false)
  })
})

test('a broken list file is made again and only the user can read it', () => {
  const file = join(folder(), 'mail.db')
  writeFileSync(file, 'not a database')
  const db = new MailDb(file)
  onTestFinished(() => db.close())
  db.useValidity('a', '1')
  expect(db.page(5)).toEqual([])
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
})

test('without accounts nothing is opened', () => {
  const s = service(undefined)
  s.mail.start()
  expect(s.mail.page()).toEqual({ rows: [], accounts: [] })
  expect(readdirSync(s.dir).filter((f) => f.startsWith('mail'))).toEqual([])
})
