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
const failed = (failure: 'closed' | 'denied') => new RequestFailed('refused', '원문', 'file_failed', 409, failure)
const reply = (status: number, body: unknown) =>
  vi.fn<Fetch>(async () => new Response(JSON.stringify(body), { status }))
const credentials = { origin: 'http://pc', token: 'T', deviceName: '폰' }

test('폴더를 앞에 두고 숨김 파일을 감춘 수를 센다', () => {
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

test('이름, 권한, 글로 열어 볼 파일을 가린다', () => {
  expect(['a', '..', '.', '', 'a/b', '한글 .txt'].map(goodName)).toEqual([true, false, false, false, false, true])
  expect(modeText(0o754)).toBe('rwxr-xr--')
  const file = (name: string, size = 10, kind: 'file' | 'link' = 'file') => maybeText({ name, size, kind })
  expect(['nginx.conf', 'Makefile', '.env'].every((n) => file(n))).toBe(true)
  expect(['a.PNG', 'dump.tar.gz'].some((n) => file(n))).toBe(false)
  // 큰 파일은 서버가 글로 열어 주지 않는다. 링크의 크기로는 알 수 없다.
  expect([file('app.log', 3_000_000), file('app.log', 3_000_000, 'link')]).toEqual([false, true])
})

test('요청에 잠금을 푼 표를 싣고 파일 오류의 까닭을 가져온다', async () => {
  const doFetch = reply(409, { code: 'file_failed', failure: 'closed', message: '닫힘' })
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

test('모르는 까닭은 처리하지 못함으로 보고, 옛 컴퓨터는 업데이트하라고 한다', async () => {
  const odd = await remoteFiles(reply(400, { code: 'file_failed', failure: '새것' }), credentials, () => undefined)
    .list('c', '/')
    .catch((x: unknown) => x)
  expect(fileFailureText(t, odd)).toBe(t('rf.fail.failed'))
  const old = await remoteFiles(
    vi.fn<Fetch>(async () => new Response('없음', { status: 404 })),
    credentials,
    () => undefined,
  )
    .list('c', '/')
    .catch((x: unknown) => x)
  expect(fileFailureText(t, old)).toBe(t('rf.unsupported'))
})

test('지운 글 파일은 글을 그대로 보내 다시 만든다', async () => {
  const doFetch = reply(200, { ok: true })
  await remoteFiles(doFetch, credentials, () => undefined).create('c', '/a.txt', '가\n')
  expect(doFetch.mock.calls[0]![1]).toMatchObject({ method: 'PUT', body: '가\n' })
})

test('닫혀 있으면 다시 붙고 한 번 더 한다', async () => {
  const run = vi.fn(async () => 'ok').mockRejectedValueOnce(failed('closed'))
  const reopen = vi.fn(async () => '/home')
  expect(await withFiles(run, reopen)).toBe('ok')
  expect(reopen).toHaveBeenCalledWith(false)
  expect(run).toHaveBeenCalledTimes(2)
})

test('붙기를 그만두면 처음 까닭을 알리고, 다른 오류에는 다시 붙지 않는다', async () => {
  const locked = new RequestFailed('refused', '잠김', 'locked', 403)
  const reopen = vi.fn(async () => undefined)
  await expect(withFiles(() => Promise.reject(locked), reopen)).rejects.toBe(locked)
  expect(reopen).toHaveBeenCalledWith(true)
  await expect(withFiles(() => Promise.reject(failed('denied')), reopen)).rejects.toMatchObject({ failure: 'denied' })
  expect(reopen).toHaveBeenCalledTimes(1)
})

test('같은 서버를 여럿이 기다려도 창은 하나이고, 닫히면 다음에 새로 띄운다', async () => {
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

test('접속 창은 셸 대신 파일을 열고, 비밀번호를 물은 뒤 이어진다', async () => {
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

test('지울 것과 전송을 글로 적는다', () => {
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

test('겹치는 이름은 풀어쓴 한글까지 찾아내고 고른 대로 자리를 정한다', () => {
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
  // 폴더는 덮어쓰지 않는다.
  expect(to('overwrite')).toEqual(['/up/사진.jpg!', '/up/b.txt', '/up/dir (2)'])
})

test('고른 것끼리 이름이 같아도 서로 덮어쓰지 않는다', () => {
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

test('하나씩 올리고, 실패해도 다음 것을 올리며, 실패한 것은 다시 올린다', async () => {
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

test('올리는 중에 취소하면 멈추고 다음 것을 올린다', async () => {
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
