import iconv from 'iconv-lite'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { openReader } from '../src/reader.js'
import { startFakeImap, text, word, type FakeImap, type FakeImapOptions, type FakeMessage } from './fake-imap.js'

const day = 86_400_000
const at = new Date('2026-12-20T03:04:05Z')
const since = new Date(at.getTime() - 90 * day)
const auth = { address: 'me@example.com', password: 'app-pass' }
const servers: FakeImap[] = []

async function start(messages: FakeMessage[], options?: FakeImapOptions) {
  const server = await startFakeImap(messages, options)
  servers.push(server)
  onTestFinished(() => server.stop())
  return server
}
async function open(messages: FakeMessage[], options?: FakeImapOptions) {
  const server = await start(messages, options)
  const reader = await openReader(server.endpoint, auth)
  onTestFinished(() => reader.close())
  return { server, reader }
}
async function read(content: AsyncIterable<unknown>) {
  const all: Buffer[] = []
  for await (const b of content) all.push(b as Buffer)
  return Buffer.concat(all)
}

// Whatever a test does, the mailbox must never be touched.
afterEach(() => {
  for (const s of servers.splice(0)) expect(s.violations).toEqual([])
})

test('lists, opens, searches and downloads without a command that changes the mailbox', async () => {
  const pdf = Buffer.alloc(200_000, 7)
  const { server, reader } = await open([
    { uid: 3, at: new Date(at.getTime() - 200 * day), subject: 'Old notes' },
    { uid: 5, at },
    {
      uid: 9,
      at,
      unread: true,
      subject: 'Invoice',
      body: {
        multipart: 'mixed',
        children: [
          { multipart: 'alternative', children: [text('plain'), text('<b>rich</b>', 'text/html')] },
          { type: 'application/pdf', name: 'a.pdf', disposition: 'attachment', body: pdf },
        ],
      },
    },
  ])
  const list = await reader.list(since)
  expect(list).toEqual({ uids: [5, 9], unread: new Set([9]) })
  expect(await reader.rows([9])).toEqual([
    {
      uid: 9,
      from: { name: 'Sender', address: 'sender@example.com' },
      subject: 'Invoice',
      at: at.getTime(),
      unread: true,
      attachments: true,
    },
  ])
  const opened = await reader.open(9)
  expect(opened!.texts).toEqual([{ html: true, text: '<b>rich</b>' }])
  expect(opened!.to).toEqual([{ name: 'Me', address: 'me@example.com' }])
  expect(opened!.attachments).toMatchObject([{ part: '2', name: 'a.pdf', type: 'application/pdf' }])
  const file = await reader.attachment(9, '2')
  expect((await read(file!.content)).equals(pdf)).toBe(true)
  // Search reaches messages older than the list.
  expect(await reader.search('Old notes', 10)).toMatchObject({ rows: [{ uid: 3 }], more: false })
  expect(server.commands).toContain('EXAMINE INBOX')
  expect(server.box.messages.find((m) => m.uid === 9)!.unread).toBe(true)
  expect((await reader.list(since)).unread).toEqual(new Set([9]))
})

test('tells the service neither the operating system nor the library', async () => {
  const { server } = await open([])
  const id = server.commands.filter((c) => c.startsWith('ID')).join()
  expect(id).toContain('Pitter')
  expect(id).not.toMatch(/imapflow|postal|darwin|win32|linux|os-version/i)
})

test.each(['euc-kr', 'ks_c_5601-1987', 'cp949', 'utf-8'])('reads Korean mail in %s', async (charset) => {
  // The rare syllable exists only in the extended set.
  const korean = '견적서 뷁'
  const bytes = charset === 'utf-8' ? Buffer.from(korean) : iconv.encode(korean, 'cp949')
  const { reader } = await open([
    {
      uid: 1,
      at,
      subject: word(charset, bytes),
      fromName: word(charset, bytes),
      body: {
        multipart: 'mixed',
        children: [
          { type: 'text/html', charset, body: bytes },
          { type: 'application/pdf', name: word(charset, bytes), disposition: 'attachment', body: Buffer.from('x') },
        ],
      },
    },
  ])
  const m = await reader.open(1)
  expect(m!.row).toMatchObject({ subject: korean, from: { name: korean } })
  expect(m!.texts[0]!.text).toBe(korean)
  expect(m!.attachments[0]!.name).toBe(korean)
  expect((await reader.search('뷁', 5)).rows).toHaveLength(charset === 'utf-8' ? 1 : 0)
})

test('survives odd messages: one part, no text, a broken header and a forwarded message', async () => {
  const { reader } = await open([
    { uid: 1, at, body: text('only text') },
    { uid: 2, at, body: { type: 'image/png', id: 'x', body: Buffer.from('png') } },
    { uid: 3, at, subject: '=?utf-8?B?%%%?= =?nope?Q?a?=' },
    {
      uid: 4,
      at,
      body: { multipart: 'mixed', children: [text('see below'), { type: 'message/rfc822', body: Buffer.from('m') }] },
    },
  ])
  expect((await reader.open(1))!.texts).toEqual([{ html: false, text: 'only text' }])
  const image = await reader.open(2)
  expect(image).toMatchObject({ texts: [], attachments: [{ part: '1', type: 'image/png' }] })
  expect((await read((await reader.attachment(2, '1'))!.content)).toString()).toBe('png')
  expect(typeof (await reader.open(3))!.row.subject).toBe('string')
  expect((await reader.open(4))!.attachments).toMatchObject([{ part: '2', type: 'message/rfc822' }])
  expect(await reader.open(99)).toBeUndefined()
  expect(await reader.attachment(1, '7')).toBeUndefined()
})

test('puts shown images into the text and lists the others as attachments', async () => {
  const image = (id: string) => ({ type: 'image/png', id, disposition: 'inline', body: Buffer.from(id) })
  const { reader } = await open([
    {
      uid: 1,
      at,
      body: {
        multipart: 'related',
        children: [text('<img src="cid:logo@x">', 'text/html'), image('logo@x'), image('other@x')],
      },
    },
  ])
  const m = await reader.open(1)
  expect(m!.images).toEqual({ 'logo@x': `data:image/png;base64,${Buffer.from('logo@x').toString('base64')}` })
  expect(m!.attachments).toMatchObject([{ part: '3', type: 'image/png' }])
})

test('cuts a very long text and says so', async () => {
  const { reader } = await open([{ uid: 1, at, body: text('가'.repeat(700_000)) }])
  const m = await reader.open(1)
  expect(m!.truncated).toBe(true)
  expect(Buffer.byteLength(m!.texts[0]!.text)).toBeLessThanOrEqual(2_000_003)
})

test('names the reason of a failure without the address or the password', async () => {
  const refused = async (options: FakeImapOptions, more = {}) => {
    const server = await start([], options)
    return openReader({ ...server.endpoint, ...more }, auth).then(
      () => 'opened',
      (e: Error) => e,
    )
  }
  const wrong = await refused({ password: 'different' })
  expect(wrong).toMatchObject({ failure: 'auth', command: 'LOGIN' })
  expect(JSON.stringify(wrong, Object.getOwnPropertyNames(wrong))).not.toMatch(/app-pass|me@example/)
  // A busy service is not a wrong password, so it may be tried again.
  expect(await refused({ refusal: 'UNAVAILABLE' })).toMatchObject({ failure: 'lost' })
  expect(await refused({}, { ca: undefined })).toMatchObject({ failure: 'tls' })
  expect(await refused({}, { servername: 'mail.example.com' })).toMatchObject({ failure: 'tls' })
  expect(await refused({ writable: true })).toMatchObject({ failure: 'protocol', command: 'EXAMINE' })
  const gone = await start([])
  await gone.stop()
  await expect(openReader(gone.endpoint, auth)).rejects.toMatchObject({ failure: 'lost' })
  const off = await open([{ uid: 1, at }], { noSearch: true })
  await expect(off.reader.search('x', 5)).rejects.toMatchObject({ failure: 'protocol', command: 'SEARCH' })
})

test('reports new mail and a dropped connection, but not its own close', async () => {
  const { server, reader } = await open([{ uid: 1, at }])
  const changed = vi.fn()
  const lost = vi.fn()
  reader.watch(changed)
  reader.onLost(lost)
  server.add({ uid: 2, at })
  // The library starts listening on its own after a pause; ask once so the news arrives now.
  await reader.list(since)
  await vi.waitFor(() => expect(changed).toHaveBeenCalled())
  server.drop()
  await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1))
  await expect(reader.list(since)).rejects.toMatchObject({ failure: 'lost' })

  const second = await open([])
  const own = vi.fn()
  second.reader.onLost(own)
  second.reader.close()
  await vi.waitFor(() => expect(second.server.connections()).toBe(0))
  expect(own).not.toHaveBeenCalled()
})
