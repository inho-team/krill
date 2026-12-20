import { beforeEach, expect, test, vi } from 'vitest'
import type { CallOptions } from '../src/rpc.js'

type Params = { src?: string; offset?: number; file?: string; sessionId?: string }
const calls: { method: string; params: Params; opts: CallOptions }[] = []
let reply: (method: string, params: Params) => unknown
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrcaRaw: async (_c: unknown, method: string, params: Params, opts: CallOptions) => {
    calls.push({ method, params, opts })
    return reply(method, params)
  },
}))
const { readAgentVisual } = await import('../src/visual-read.js')
const { AGENT_CLIENT_CAPABILITIES } = await import('../src/agent-session.js')

const ok = (result: unknown) => ({ id: 'x', ok: true, result })
const failed = (code: string) => ({ id: 'x', ok: false, error: { code, message: '이유' } })
const page = (html: string) => ok({ ok: true, revision: 'r1', sizeBytes: html.length, html })
const image = (bytes: Buffer, offset: number, size: number) =>
  ok({
    ok: true,
    revision: 'i1',
    mimeType: 'image/png',
    sizeBytes: size,
    offset,
    base64: bytes.toString('base64'),
  })
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const read = (lang: 'ko' | 'en' = 'ko', signal?: AbortSignal) =>
  readAgentVisual({}, 's-1', 'a.html', { lang, ...(signal ? { signal } : {}) })

beforeEach(() => {
  calls.length = 0
})

test('이미지 없는 그림은 그대로 준다', async () => {
  const html = '<h1>차트</h1><a href="https://a.test/">x</a>'
  reply = () => page(html)
  expect(await read()).toEqual({ ok: true, html, isolated: false, links: [] })
  expect(calls).toEqual([
    {
      method: 'agentSession.readVisual',
      params: { sessionId: 's-1', file: 'a.html' },
      opts: { capabilities: AGENT_CLIENT_CAPABILITIES, timeoutMs: 30_000 },
    },
  ])
})

test('로컬 이미지를 나눠 읽어 채우고, 격리 그림에서 열 수 있는 링크를 준다', async () => {
  reply = (m, p) =>
    m === 'agentSession.readVisual'
      ? page('<a href="https://a.test/">x</a><img src="shot.png">')
      : p.offset
        ? image(PNG.subarray(p.offset), p.offset, PNG.length)
        : image(PNG.subarray(0, 30), 0, PNG.length)
  const r = await read()
  expect(r).toMatchObject({ ok: true, isolated: true, links: ['https://a.test/'] })
  expect(r.ok && r.html).toContain(`src="data:image/png;base64,${PNG.toString('base64')}"`)
  expect(calls.filter((c) => c.method === 'agentSession.readVisualImage').map((c) => c.params.offset)).toEqual([
    undefined,
    30,
  ])
})

test.each([
  ['ko', '이미지가 없습니다'],
  ['en', 'Image not found'],
] as const)('이미지 하나만 없으면 그 자리에만 이유를 쓴다(%s)', async (lang, label) => {
  reply = (m, p) =>
    m === 'agentSession.readVisual'
      ? page('<p>본문</p><img src="a.png"><img src="b.png">')
      : p.src === 'a.png'
        ? ok({ ok: false, error: 'not_found' })
        : image(PNG, 0, PNG.length)
  const r = await read(lang)
  expect(r).toMatchObject({ ok: true, isolated: true })
  const html = r.ok ? r.html : ''
  expect(decodeURIComponent(html)).toContain(label)
  expect(html).toContain('data:image/png;base64,')
  expect(html).toContain('<p>본문</p>')
})

test('이미지 하나에서 orca가 오류로 답해도 나머지는 보인다', async () => {
  reply = (m, p) =>
    m === 'agentSession.readVisual'
      ? page('<p>본문</p><img src="a.png"><img src="b.png">')
      : p.src === 'a.png'
        ? failed('runtime_error')
        : image(PNG, 0, PNG.length)
  const r = await read()
  const html = r.ok ? r.html : ''
  expect(decodeURIComponent(html)).toContain('이미지를 읽지 못했습니다')
  expect(html).toContain('data:image/png;base64,')
  expect(html).toContain('<p>본문</p>')
})

test('모르는 이미지 응답은 오류로 올린다', async () => {
  reply = (m) => (m === 'agentSession.readVisual' ? page('<img src="a.png">') : ok({ ok: false, error: 'weird' }))
  await expect(read()).rejects.toMatchObject({
    name: 'UnexpectedOrcaResponse',
    method: 'agentSession.readVisualImage',
  })
})

test('이미지를 하나도 읽지 못해도 격리한다', async () => {
  reply = (m) => (m === 'agentSession.readVisual' ? page('<img src="a.png">') : ok({ ok: false, error: 'denied' }))
  expect(await read()).toMatchObject({ ok: true, isolated: true })
})

test.each([
  ['not_found', 'missing'],
  ['session_not_found', 'missing'],
  ['not_a_file', 'unreadable'],
  ['outside_folder', 'unreadable'],
  ['too_large', 'unreadable'],
  ['not_text', 'unreadable'],
  ['unsupported_location', 'unreadable'],
])('%s → %s', async (error, reason) => {
  reply = () => ok({ ok: false, error })
  expect(await read()).toEqual({ ok: false, reason })
})

test('그림을 모르는 orca', async () => {
  reply = () => failed('method_not_found')
  expect(await read()).toEqual({ ok: false, reason: 'unsupported' })
})

test('다른 실패는 오류로 올린다', async () => {
  reply = () => failed('runtime_error')
  await expect(read()).rejects.toMatchObject({ name: 'OrcaRpcError', code: 'runtime_error' })
  reply = () => ok({ ok: false, error: 'weird' })
  await expect(read()).rejects.toMatchObject({
    name: 'UnexpectedOrcaResponse',
    method: 'agentSession.readVisual',
  })
})

test('중단하면 남은 이미지를 읽지 않는다', async () => {
  const stop = new AbortController()
  reply = (m) => {
    if (m === 'agentSession.readVisual') return page('<img src="a.png"><img src="b.png"><img src="c.png">')
    stop.abort()
    return image(PNG, 0, PNG.length)
  }
  await expect(read('ko', stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(calls.filter((c) => c.method === 'agentSession.readVisualImage')).toHaveLength(1)
})
