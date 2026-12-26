import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  KNOWLEDGE_FILE_MAX,
  KNOWLEDGE_PASTE_MAX,
  UNLOCK_HEADER,
  type KnowledgeAnswer,
  type KnowledgeHit,
  type KnowledgeLink,
  type KnowledgeSnapshot,
  type KnowledgeSource,
  type KnowledgeSourceAdded,
  type KnowledgeText,
  type KnowledgeTopic,
  type Unlocked,
} from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AiRun } from '../src/knowledge/ask.js'
import type { KnowledgeFiles } from '../src/knowledge/knowledge.js'
import { pair, start } from './external-fixture.js'
import { screen } from './helpers.js'
import { nodeReader } from './node-reader.js'

const at = '/api/v1/knowledge'
const src = (path: string) => fileURLToPath(new URL(`../src/knowledge/${path}`, import.meta.url))
const REFUND = '환불은 결제 승인 번호를 확인한 뒤 시작한다. 카드 환불은 영업일 기준으로 사흘 걸린다.'
const SECRET = '비밀 계약의 환불 위약금은 구천만 원이다.'
const PIN = '482913'

type Reply<T> = { status: number; body: T }
type Call = <T = { code: string; message: string }>(
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
) => Promise<Reply<T>>

const caller =
  (base: string, auth: Record<string, string>): Call =>
  async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...auth, 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json().catch(() => null)) as never }
  }

async function setup(more: Partial<KnowledgeFiles> = {}) {
  const base = mkdtempSync(join(tmpdir(), 'pitter-routes-'))
  const prompts: string[] = []
  const logs: string[] = []
  const reply = JSON.stringify({
    sentences: [{ text: '사흘 걸린다.', quotes: [{ n: 1, text: '영업일 기준으로 사흘 걸린다' }] }],
  })
  const dir = join(base, '지식')
  const t = await start('ok', undefined, {
    log: (line) => logs.push(line),
    knowledge: {
      dir,
      reader: src('reader/main.ts'),
      indexWorker: src('index-worker.ts'),
      spawnReader: nodeReader,
      execArgv: ['--import', 'tsx'],
      ai: async (prompt) => {
        prompts.push(prompt)
        return reply
      },
      ...more,
    },
  })
  onTestFinished(() => rmSync(base, { recursive: true, force: true }))
  const mac = caller(t.server.url, { authorization: 'Bearer test-session-token' })
  const phone = async () => {
    const ext = `http://127.0.0.1:${(await t.enable()).port}`
    const { cookie } = await pair(t, ext)
    return { ext, call: caller(ext, { cookie }) }
  }
  const topic = async (name: string, kind = 'dev', call = mac) =>
    (await call<{ topic: KnowledgeTopic }>('POST', `${at}/topics`, { name, kind })).body.topic.id
  const ready = (topicId: string, id: string) =>
    vi.waitFor(async () => {
      const { source } = (await mac<{ source: KnowledgeSource }>('GET', `${at}/topics/${topicId}/sources/${id}`)).body
      expect(source.status).toBe('ready')
      return source
    }, 10_000)
  const paste = async (topicId: string, text: string, call = mac) => {
    const { body } = await call<KnowledgeSourceAdded>('POST', `${at}/topics/${topicId}/sources`, {
      kind: 'paste',
      text,
    })
    await ready(topicId, body.source.id)
    return body.source.id
  }
  const found = (text: string, count: number) =>
    vi.waitFor(async () => {
      const { hits } = (await mac<{ hits: KnowledgeHit[] }>('POST', `${at}/search`, { text })).body
      expect(hits).toHaveLength(count)
      return hits
    }, 10_000)
  const ended = (id: string, call = mac) =>
    vi.waitFor(async () => {
      const { answer } = (await call<{ answer: KnowledgeAnswer }>('GET', `${at}/answers/${id}`)).body
      expect(answer.status).not.toBe('running')
      return answer
    }, 10_000)
  return { ...t, base, dir, prompts, logs, mac, phone, topic, ready, paste, found, ended }
}

const ROUTES = [
  ['GET', ''],
  ['PUT', '/folder'],
  ['POST', '/reindex'],
  ['POST', '/search'],
  ['POST', '/topics'],
  ['PATCH', '/topics/topic001'],
  ['DELETE', '/topics/topic001'],
  ['GET', '/topics/topic001/sources'],
  ['POST', '/topics/topic001/sources'],
  ['GET', '/topics/topic001/sources/source01'],
  ['PATCH', '/topics/topic001/sources/source01'],
  ['DELETE', '/topics/topic001/sources/source01'],
  ['GET', '/topics/topic001/sources/source01/text'],
  ['POST', '/topics/topic001/sources/source01/link'],
  ['GET', '/topics/topic001/answers'],
  ['POST', '/ask'],
  ['GET', '/answers/answer01'],
  ['POST', '/answers/answer01/cancel'],
] as const

test('no route answers without authentication, and just turning it on does not create the folder', async () => {
  const t = await setup()
  const { ext } = await t.phone()
  for (const base of [t.server.url, ext])
    for (const [method, path] of ROUTES)
      expect((await caller(base, {})(method, at + path, method === 'GET' ? undefined : {})).status, path).toBe(401)
  expect((await caller(ext, {})('GET', '/knowledge-file/none')).status).toBe(404)
  expect((await t.mac<KnowledgeSnapshot>('GET', at)).body).toMatchObject({ available: true, topics: [], dir: t.dir })
  expect(existsSync(t.dir)).toBe(false)
})

test('adds, searches, asks, and reads the original text at the place the answer points to', async () => {
  const t = await setup()
  const topic = await t.topic('업무')
  const id = await t.paste(topic, REFUND)
  const [hit] = await t.found('환불', 1)
  expect(hit).toMatchObject({ sourceId: id, topicId: topic })
  const asked = await t.mac<{ answer: KnowledgeAnswer }>('POST', `${at}/ask`, {
    topicId: topic,
    question: '환불은 며칠 걸려?',
  })
  expect(asked.body.answer).toMatchObject({ status: 'running' })
  const answer = await t.ended(asked.body.answer.id)
  expect(answer).toMatchObject({ status: 'done', sent: [id], sentences: [{ checked: true }] })
  const { start, end } = answer.sentences[0]!.quotes[0]!.spot!
  const text = await t.mac<KnowledgeText>('GET', `${at}/topics/${topic}/sources/${id}/text?start=${start}&end=${end}`)
  expect(text.body).toEqual({ text: '영업일 기준으로 사흘 걸린다', start, end, total: REFUND.length })
  const list = await t.mac<{ answers: KnowledgeAnswer[] }>('GET', `${at}/topics/${topic}/answers`)
  expect(list.body.answers).toEqual([answer])
  expect((await t.mac('POST', `${at}/answers/${answer.id}/cancel`)).body).toEqual({ answer })
  expect((await t.mac('POST', `${at}/reindex`)).body).toEqual({ ok: true })
  await t.found('환불', 1)
  expect(t.logs.join('\n')).not.toMatch(/환불|영업일/)
})

test('a phone adds and asks, but deleting and changing need the admin lock to be opened', async () => {
  const t = await setup()
  const { call } = await t.phone()
  const topic = await t.topic('업무', 'work', call)
  const id = await t.paste(topic, SECRET, call)
  const locked = [
    ['PATCH', `/topics/${topic}/sources/${id}`, { ai: false }],
    ['PATCH', `/topics/${topic}`, { ai: true }],
    ['PATCH', `/topics/${topic}`, { name: '새 이름' }],
    ['DELETE', `/topics/${topic}/sources/${id}`],
    ['DELETE', `/topics/${topic}`],
  ] as const
  for (const [method, path, body] of locked)
    expect(await call(method, at + path, body), path).toMatchObject({ status: 403, body: { code: 'locked' } })

  // Work knowledge starts out not being sent to the AI. It still shows in screen search.
  const { answer } = (
    await call<{ answer: KnowledgeAnswer }>('POST', `${at}/ask`, { topicId: topic, question: '위약금은?' })
  ).body
  expect(await t.ended(answer.id, call)).toMatchObject({ status: 'done', notFound: true, sent: [] })
  expect(t.prompts).toEqual([])
  await t.found('위약금', 1)

  await t.mac('PUT', '/api/v1/admin-lock/pin', { pin: PIN })
  const { token } = (await call<Unlocked>('POST', '/api/v1/unlock/pin', { pin: PIN })).body
  for (const [method, path, body] of locked)
    expect((await call(method, at + path, body, { [UNLOCK_HEADER]: token })).status, path).toBe(200)
  await t.found('위약금', 0)

  // The location of the folder cannot be seen or changed from a phone even with the lock open.
  const unlocked = { [UNLOCK_HEADER]: token }
  expect((await call('PUT', `${at}/folder`, { dir: t.base }, unlocked)).status).toBe(404)
  expect((await call('GET', at, undefined, unlocked)).body).not.toHaveProperty('dir')
})

test('an ID cannot leave the folder or read a source of another topic', async () => {
  const t = await setup()
  const [mine, other] = [await t.topic('내 주제'), await t.topic('다른 주제')]
  const id = await t.paste(other, REFUND)
  for (const bad of ['..', '%2e%2e', '..%2f..%2ftopic.json', '%2Fetc%2Fpasswd', '__proto__', id])
    for (const [method, tail] of [
      ['GET', ''],
      ['GET', '/text'],
      ['POST', '/link'],
      ['DELETE', ''],
    ] as const) {
      const r = await t.mac(method, `${at}/topics/${mine}/sources/${bad}${tail}`)
      expect(r.status, `${method} ${bad}${tail}`).toBe(404)
      expect(JSON.stringify(r.body)).not.toContain(t.base)
    }
  expect((await t.mac('GET', `${at}/topics/%2e%2e%2f/sources`)).status).toBe(404)
  await t.ready(other, id)
  const ask = await t.mac('POST', `${at}/ask`, { topicId: '../../etc', question: '환불은?' })
  expect(ask).toMatchObject({ status: 400, body: { code: 'bad_request' } })
})

test('refuses what is too large, of an unknown kind or a file that is gone, with the reason', async () => {
  const t = await setup()
  const topic = await t.topic('업무')
  const add = (body: object) => t.mac('POST', `${at}/topics/${topic}/sources`, body)
  const upload = (name: string, bytes: Uint8Array) =>
    t.mac<{ id: string }>('POST', `/api/v1/files?name=${encodeURIComponent(name)}`, bytes)
  expect((await upload('큰.pdf', new Uint8Array(KNOWLEDGE_FILE_MAX + 1))).status).toBe(413)
  expect((await add({ kind: 'paste', text: '가'.repeat(KNOWLEDGE_PASTE_MAX + 1) })).status).toBe(400)
  const exe = (await upload('도구.exe', Buffer.from('MZ'))).body.id
  expect(await add({ kind: 'file', file: exe })).toMatchObject({ status: 400, body: { message: /PDF, CSV/ } })
  // This file was already taken out once.
  expect(await add({ kind: 'file', file: exe })).toMatchObject({ status: 400, body: { message: /expired/ } })
  expect((await add({ kind: 'web', url: 'file:///etc/passwd' })).status).toBe(400)

  const csv = (await upload('가격.csv', Buffer.from('이름,값\n사과,천 원\n'))).body.id
  const { source } = (
    await t.mac<KnowledgeSourceAdded>('POST', `${at}/topics/${topic}/sources`, { kind: 'file', file: csv })
  ).body
  expect(source).toMatchObject({ kind: 'csv', title: '가격.csv' })
  await t.ready(topic, source.id)
  rmSync(join(t.dir, '업무', 'sources', source.id, 'text.md'))
  const gone = await t.mac('GET', `${at}/topics/${topic}/sources/${source.id}/text`)
  expect(gone).toMatchObject({ status: 404, body: { message: /다시 색인/ } })
})

test('received HTML is given only as a download, and its address ends when the source is deleted', async () => {
  const html = Buffer.from(
    `<html><body><article><script>alert(1)</script><p>${REFUND.repeat(9)}</p></article></body></html>`,
  )
  const t = await setup({ fetch: async (url) => ({ kind: 'web', bytes: html, url }) as never })
  const topic = await t.topic('업무')
  const { source } = (
    await t.mac<KnowledgeSourceAdded>('POST', `${at}/topics/${topic}/sources`, {
      kind: 'web',
      url: 'https://example.com/환불',
    })
  ).body
  await t.ready(topic, source.id)
  const { ext, call } = await t.phone()
  const path = `${at}/topics/${topic}/sources/${source.id}`
  const { url } = (await call<KnowledgeLink>('POST', `${path}/link`)).body
  const r = await fetch(ext + url)
  expect(r.status).toBe(200)
  expect(Object.fromEntries(r.headers)).toMatchObject({
    'content-type': 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'content-disposition': expect.stringMatching(/^attachment; filename\*=UTF-8''[\w%.~-]+\.html$/),
    'content-security-policy': expect.stringContaining('sandbox'),
    'cache-control': 'private, no-store',
  })
  expect(Buffer.from(await r.arrayBuffer())).toEqual(html)
  await t.mac('DELETE', path)
  expect((await fetch(ext + url)).status).toBe(404)
})

test('the screen is sent only the changed numbers and counts', async () => {
  const t = await setup()
  const w = await screen(t.server.url)
  const topic = await t.topic('업무')
  await t.paste(topic, REFUND)
  const { answer } = (
    await t.mac<{ answer: KnowledgeAnswer }>('POST', `${at}/ask`, { topicId: topic, question: '환불은?' })
  ).body
  await t.ended(answer.id)
  const got = await vi.waitFor(() => {
    const all = w.ofType('knowledge.changed')
    expect(all.some((m) => m.topics[0]?.running === 1)).toBe(true)
    expect(all.at(-1)!.topics).toEqual([{ id: topic, sources: 1, reading: 0, running: 0 }])
    return all
  })
  const revisions = got.map((m) => m.revision)
  expect(revisions).toEqual(revisions.toSorted((a, b) => a - b))
  expect(JSON.stringify(got)).not.toMatch(/환불|사흘|업무/)
  // A screen that attaches again gets the current state at once.
  const again = await screen(t.server.url)
  await vi.waitFor(() => expect(again.ofType('knowledge.changed')[0]).toEqual(got.at(-1)))
  w.ws.close()
  again.ws.close()
})

test('changing the folder in the Mac window shows only what is in that folder and closes running answers', async () => {
  const never: AiRun = (_p, signal) =>
    new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped'))))
  const t = await setup({ ai: never })
  const topic = await t.topic('업무')
  await t.paste(topic, REFUND)
  const { answer } = (
    await t.mac<{ answer: KnowledgeAnswer }>('POST', `${at}/ask`, { topicId: topic, question: '환불은?' })
  ).body
  const next = join(t.base, '새 폴더')
  for (const dir of [next, '새 폴더', join(t.dir, '업무', 'topic.json')])
    expect((await t.mac('PUT', `${at}/folder`, { dir })).status, dir).toBe(400)
  mkdirSync(next)
  expect((await t.mac('PUT', `${at}/folder`, { dir: next })).status).toBe(200)
  expect((await t.mac<KnowledgeSnapshot>('GET', at)).body).toMatchObject({ topics: [], dir: next })
  await t.found('환불', 0)
  await t.mac('PUT', `${at}/folder`, { dir: t.dir })
  await t.found('환불', 1)
  expect(await t.ended(answer.id)).toMatchObject({ status: 'failed', error: 'restarted' })
})

test('an app without the reader part gives the reason and does not add anything', async () => {
  const t = await setup({ reader: '/nonexistent/reader.mjs' })
  const topic = await t.topic('업무')
  const add = await t.mac('POST', `${at}/topics/${topic}/sources`, { kind: 'paste', text: REFUND })
  expect(add).toMatchObject({ status: 503, body: { code: 'knowledge_unavailable' } })
  expect((await t.mac<KnowledgeSnapshot>('GET', at)).body).toMatchObject({ available: false, topics: [{ sources: 0 }] })
})
