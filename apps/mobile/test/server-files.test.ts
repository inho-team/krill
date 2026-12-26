import type { FolderListing, RemoteEntry, Transfer } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { RequestFailed, type Fetch } from '../src/connection/api'
import { remoteFiles } from '../src/connection/remote-files'
import { translator } from '../src/i18n/text'
import { Unlock } from '../src/state/admin'
import { ServerOpening } from '../src/state/connections'
import type { Connections } from '../src/connection/connections'
import {
  countText,
  fileFailureText,
  FilesGate,
  goodName,
  maybeText,
  modeText,
  nextAct,
  ratioOf,
  shownEntries,
  transferText,
  withFiles,
} from '../src/state/server-files'
import { planUpload, sameNames, Uploads, type Send, type Wanted } from '../src/state/uploads'

const t = translator('ko')
const entry = (name: string, more: Partial<RemoteEntry> = {}): RemoteEntry => ({
  name,
  kind: 'file',
  size: 1,
  modifiedAt: 0,
  ...more,
})
const failed = (failure: 'closed' | 'denied') => new RequestFailed('refused', 'original', 'file_failed', 409, failure)
const reply = (status: number, body: unknown) =>
  vi.fn<Fetch>(async () => new Response(JSON.stringify(body), { status }))
const credentials = { origin: 'http://pc', token: 'T', deviceName: 'phone' }

test('puts folders first and counts the hidden files left out', () => {
  const l: FolderListing = {
    path: '/a',
    entries: [
      entry('b10'),
      entry('b2'),
      entry('.env'),
      entry('zdir', { kind: 'dir' }),
      entry('alink', { kind: 'link', target: 'dir' }),
    ],
  }
  const some = shownEntries(l, false)
  expect(some.entries.map((e) => e.name)).toEqual(['alink', 'zdir', 'b2', 'b10'])
  expect(some.hidden).toBe(1)
  expect(shownEntries(l, true).entries.map((e) => e.name)).toContain('.env')
})

test('tells names, permissions and files worth opening as text', () => {
  expect(['a', '..', '.', '', 'a/b', '한글 .txt'].map(goodName)).toEqual([true, false, false, false, false, true])
  expect(modeText(0o754)).toBe('rwxr-xr--')
  const file = (name: string, size = 10, kind: 'file' | 'link' = 'file') => maybeText({ name, size, kind })
  expect(['nginx.conf', 'Makefile', '.env'].every((n) => file(n))).toBe(true)
  expect(['a.PNG', 'dump.tar.gz'].some((n) => file(n))).toBe(false)
  // The server does not open large files as text. A link's size does not tell.
  expect([file('app.log', 3_000_000), file('app.log', 3_000_000, 'link')]).toEqual([false, true])
})

test('includes the unlock token in requests and gets the reason for a file error', async () => {
  const doFetch = reply(409, { code: 'file_failed', failure: 'closed', message: 'closed' })
  const f = remoteFiles(doFetch, credentials, () => 'U')
  const e = await f.list('c 1', '/a b').catch((x: unknown) => x)
  expect(e).toMatchObject({ code: 'file_failed', failure: 'closed', status: 409 })
  expect(fileFailureText(t, e)).toBe(t('rf.fail.closed'))
  const [url, init] = doFetch.mock.calls[0]!
  expect(url).toBe('http://pc/api/v1/connections/c%201/files?path=%2Fa%20b')
  expect(init!.headers).toMatchObject({ authorization: 'Bearer T', 'x-pitter-unlock': 'U' })
  expect(f.content('c', '/a&b', true).uri).toBe(
    'http://pc/api/v1/connections/c/files/content?path=%2Fa%26b&overwrite=1',
  )
})

test('treats an unknown reason as failed, and tells the user to update an old computer', async () => {
  const odd = await remoteFiles(reply(400, { code: 'file_failed', failure: 'brand_new' }), credentials, () => undefined)
    .list('c', '/')
    .catch((x: unknown) => x)
  expect(fileFailureText(t, odd)).toBe(t('rf.fail.failed'))
  const old = await remoteFiles(
    vi.fn<Fetch>(async () => new Response('missing', { status: 404 })),
    credentials,
    () => undefined,
  )
    .list('c', '/')
    .catch((x: unknown) => x)
  expect(fileFailureText(t, old)).toBe(t('rf.unsupported'))
})

test('creates a deleted text file again by sending the text as is', async () => {
  const doFetch = reply(200, { ok: true })
  await remoteFiles(doFetch, credentials, () => undefined).create('c', '/a.txt', 'a\n')
  expect(doFetch.mock.calls[0]![1]).toMatchObject({ method: 'PUT', body: 'a\n' })
})

test('if closed, reconnects and tries once more', async () => {
  const run = vi.fn(async () => 'ok').mockRejectedValueOnce(failed('closed'))
  const reopen = vi.fn(async () => '/home')
  expect(await withFiles(run, reopen)).toBe('ok')
  expect(reopen).toHaveBeenCalledWith(false)
  expect(run).toHaveBeenCalledTimes(2)
})

test('reports the first reason when reconnecting is cancelled, and does not reconnect for other errors', async () => {
  const locked = new RequestFailed('refused', 'locked', 'locked', 403)
  const reopen = vi.fn(async () => undefined)
  await expect(withFiles(() => Promise.reject(locked), reopen)).rejects.toBe(locked)
  expect(reopen).toHaveBeenCalledWith(true)
  await expect(withFiles(() => Promise.reject(failed('denied')), reopen)).rejects.toMatchObject({ failure: 'denied' })
  expect(reopen).toHaveBeenCalledTimes(1)
})

test('one dialog even when several wait for the same server, and a new one next time after it closes', async () => {
  const gate = new FilesGate()
  const show = vi.fn()
  const both = [gate.open('c', show), gate.open('c', show)]
  expect(show).toHaveBeenCalledTimes(1)
  gate.settle('c', '/home')
  gate.settle('c')
  expect(await Promise.all(both)).toEqual(['/home', '/home'])
  const next = gate.open('c', show)
  gate.settle('c')
  expect(await next).toBeUndefined()
  expect(show).toHaveBeenCalledTimes(2)
})

test('the connect dialog opens files instead of a shell and continues after asking the password', async () => {
  const answer = vi.fn(async () => ({ state: 'files' as const, connectionId: 'c', home: '/home/me' }))
  const open = vi.fn()
  const files = vi.fn(async () => ({
    state: 'prompt' as const,
    prompt: { attempt: 'a', connectionId: 'c', kind: 'password' as const, prompts: [{ prompt: '', echo: false }] },
  }))
  const o = new ServerOpening({ open, answer } as unknown as Connections, 'c', new Unlock(() => 0), false, files)
  await o.start()
  expect(o.step.kind).toBe('prompt')
  await o.answer(['pw'])
  expect(o.step).toEqual({ kind: 'files', home: '/home/me' })
  expect(open).not.toHaveBeenCalled()
})

test('writes what will be deleted and transfers as text', () => {
  const count = { files: 3, folders: 1, links: 0, bytes: 2048, more: false }
  expect(countText(t, count)).toBe('폴더 1개, 파일 3개, 2.0KB')
  expect(countText(t, { ...count, more: true })).toContain('적어도')
  const x: Transfer = {
    id: 't',
    connectionId: 'c',
    direction: 'up',
    name: 'a',
    items: 1,
    to: '/x',
    state: 'running',
    files: { done: 1, total: 2 },
    bytes: { done: 512, total: 1024 },
    skipped: 1,
    createdAt: 0,
  }
  expect(transferText(t, x)).toBe('옮기는 중 · 512B / 1.0KB · 파일 1/2 · 링크와 특수 파일 1개 건너뜀')
  expect(ratioOf(x)).toBe(0.5)
  expect(ratioOf({ ...x, bytes: { done: 0, total: 0 } })).toBe(0.5)
  expect(nextAct(x)).toBe('pause')
  expect(nextAct({ ...x, state: 'failed', failure: 'lost' })).toBe('resume')
  expect(nextAct({ ...x, state: 'failed', failure: 'source_changed' })).toBe('restart')
  expect(nextAct({ ...x, state: 'done' })).toBeUndefined()
})

const file = (name: string) => ({ uri: `file:///${name}`, name, size: 1 })
const join = (n: string) => `/up/${n}`

test('finds clashing names even in decomposed Hangul, and decides places as chosen', () => {
  const files = [file('사진.jpg'.normalize('NFD')), file('b.txt'), file('dir')]
  const there = [
    { name: '사진.jpg', folder: false },
    { name: '사진 (2).jpg', folder: false },
    { name: 'dir', folder: true },
  ]
  expect(sameNames(files, there)).toEqual(['사진.jpg', 'dir'])
  const to = (how: 'skip' | 'rename' | 'overwrite') =>
    planUpload(files, there, join, how).map((w) => `${w.to}${w.overwrite ? '!' : ''}`)
  expect(to('skip')).toEqual(['/up/b.txt'])
  expect(to('rename')).toEqual(['/up/사진 (3).jpg', '/up/b.txt', '/up/dir (2)'])
  // Folders are not overwritten.
  expect(to('overwrite')).toEqual(['/up/사진.jpg!', '/up/b.txt', '/up/dir (2)'])
})

test('chosen files with the same name do not overwrite each other', () => {
  const twice = [file('IMG.JPG'), file('IMG.JPG')]
  expect(planUpload(twice, [], join, 'rename').map((w) => w.to)).toEqual(['/up/IMG.JPG', '/up/IMG (2).JPG'])
  const over = planUpload(twice, [{ name: 'IMG.JPG', folder: false }], join, 'overwrite')
  expect(over.map((w) => [w.to, w.overwrite])).toEqual([
    ['/up/IMG.JPG', true],
    ['/up/IMG (2).JPG', false],
  ])
})

const wanted = (name: string): Wanted => ({ ...file(name), to: join(name), overwrite: false })
const settled = () => new Promise((r) => setTimeout(r))

test('uploads one at a time, goes on after a failure, and uploads a failed one again', async () => {
  const u = new Uploads()
  const order: string[] = []
  let ok = false
  const send: Send = async (x, sent) => {
    order.push(x.name)
    sent(1)
    return x.name === 'a' && !ok ? 'lost' : undefined
  }
  u.add('c', [wanted('a'), wanted('b')], send)
  expect(order).toEqual(['a'])
  await settled()
  expect(u.list.map((x) => [x.name, x.state, x.failure])).toEqual([
    ['a', 'failed', 'lost'],
    ['b', 'done', undefined],
  ])
  expect(u.finished('c', '/up')).toBe(1)
  ok = true
  u.again(u.list[0]!.key)
  await settled()
  expect(u.list[0]).toMatchObject({ state: 'done' })
  expect(u.list[0]).not.toHaveProperty('failure')
  expect(u.finished('c', '/up')).toBe(2)
})

test('cancelling during an upload stops it and uploads the next one', async () => {
  const u = new Uploads()
  const send: Send = (x, _sent, signal) =>
    x.name === 'b'
      ? Promise.resolve(undefined)
      : new Promise((r) => signal.addEventListener('abort', () => r('offline')))
  u.add('c', [wanted('a'), wanted('b')], send)
  u.drop(u.list[0]!.key)
  await settled()
  expect(u.list.map((x) => [x.name, x.state])).toEqual([['b', 'done']])
})
