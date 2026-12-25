import { afterEach, expect, test } from 'vitest'
import { HeldFiles } from '../src/agents/agent-files.js'
import { safeName } from '../src/shared/safe-name.js'
import { screen, startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})
const CAPS = ['agent-session.attachments.v1', 'agent-session.permission-modes.v1']

async function open(over: Parameters<typeof startTestServer>[0] = {}, caps = CAPS) {
  const t = await startTestServer(over)
  close = t.server.close
  const call = async (method: string, path: string, body?: BodyInit) => {
    const r = await fetch(`${t.server.url}${path}`, { method, headers: t.auth, ...(body ? { body } : {}) })
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  const added = await call('POST', '/api/v1/hosts', JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }))
  const hostId = added.body.id as string
  Object.assign(t.fake.conns[0]!.state, { capabilities: caps })
  const ui = await screen(t.server.url)
  const hold = async (name: string, text: string) =>
    (await call('POST', `/api/v1/files?name=${encodeURIComponent(name)}`, text)).body.id as string
  const did = (...m: string[]) =>
    t.fake.agentCalls.filter((c) => m.includes(c.method)).map((c) => [c.method, ...c.args])
  return { ...t, call, hostId, ui, hold, did }
}

test('열린 채팅에 파일을 붙여 보내고 끝나면 알린다. 맡긴 파일은 한 번만 쓴다', async () => {
  const t = await open()
  const id = await t.hold('../그림.png', 'PNG')
  const send = (reqId: string) =>
    t.ui.send({ type: 'agent.send', reqId, hostId: t.hostId, sessionId: 's1', text: '', files: [id] })
  send('r1')
  await expect.poll(() => t.ui.ofType('agent.done')).toEqual([{ v: 1, type: 'agent.done', reqId: 'r1' }])
  expect(t.did('attach', 'send')).toEqual([
    ['attach', 's1', [['그림.png', 'PNG']]],
    ['send', 's1', 0, '', ['/store/그림.png']],
  ])
  send('r2')
  await expect
    .poll(() => t.ui.ofType('error').map((e) => [e.reqId, e.message]))
    .toEqual([['r2', expect.stringMatching(/만료/)]])
  expect(t.did('send')).toHaveLength(1)
  t.ui.ws.close()
})

test('새 채팅에 파일이 있으면 빈 채팅을 만들고 올린 뒤 보낸다', async () => {
  const t = await open()
  const files = [await t.hold('a.png', 'A')]
  const create = { type: 'agent.create' as const, hostId: t.hostId, worktreeId: 'wt-1', agent: 'claude', text: 'hi' }
  t.ui.send({ ...create, reqId: 'r1', permissionMode: 'ask', files })
  await expect.poll(() => t.ui.ofType('agent.created').length).toBe(1)
  const { sessionId } = t.ui.ofType('agent.created')[0]!
  expect(t.did('create', 'createEmpty', 'attach', 'send', 'close')).toEqual([
    ['createEmpty', { sessionId, worktreeId: 'wt-1', agent: 'claude', permissionMode: 'ask' }],
    ['attach', sessionId, [['a.png', 'A']]],
    ['send', sessionId, 0, 'hi', ['/store/a.png']],
  ])
  t.ui.ws.close()
})

test('올리다 실패하면 만든 빈 채팅을 닫고 이유를 알린다', async () => {
  const t = await open({
    attachAgentFiles: async () => {
      throw new Error('디스크가 가득 찼다')
    },
  })
  const files = [await t.hold('a.png', 'A')]
  t.ui.send({ type: 'agent.create', reqId: 'r', hostId: t.hostId, worktreeId: 'w', agent: 'claude', text: 'hi', files })
  await expect.poll(() => t.ui.ofType('error').map((e) => [e.reqId, e.message])).toEqual([['r', '디스크가 가득 찼다']])
  expect(t.did('createEmpty')).toHaveLength(1)
  expect(t.did('close')).toHaveLength(1)
  t.ui.ws.close()
})

test('첨부를 모르는 orca에는 채팅을 만들지도 보내지도 않는다', async () => {
  const t = await open({}, [])
  const files = [await t.hold('a.png', 'A')]
  t.ui.send({ type: 'agent.create', reqId: 'r', hostId: t.hostId, worktreeId: 'w', agent: 'claude', text: 'hi', files })
  await expect
    .poll(() => t.ui.ofType('error').map((e) => e.message))
    .toEqual([expect.stringMatching(/첨부 파일을 받지/)])
  expect(t.did('createEmpty', 'create', 'send')).toEqual([])
  t.ui.ws.close()
})

test('권한을 바꾸고, 고를 수 있는 권한을 알린다', async () => {
  const t = await open({
    agentOptions: async () => ({ models: [], current: { permissionMode: 'ask' } }),
  })
  const at = { hostId: t.hostId, sessionId: 's1' }
  t.ui.send({ type: 'agent.setOption', reqId: 'p', ...at, key: 'permissionMode', value: 'auto' })
  await expect.poll(() => t.ui.ofType('agent.done').length).toBe(1)
  expect(t.did('setOption')).toEqual([['setOption', 's1', 0, 'permissionMode', 'auto']])
  // 없는 권한은 기기까지 가지 않는다.
  t.ui.send({ type: 'agent.setOption', reqId: 'q', ...at, key: 'permissionMode', value: 'root' })
  await expect.poll(() => t.ui.ofType('error').length).toBe(1)
  expect(t.did('setOption')).toHaveLength(1)
  t.ui.send({ type: 'agent.options', reqId: 'o', ...at, agent: 'codex' })
  // 비서는 첫 말을 보내기 전에 워크트리가 없다.
  t.ui.send({ type: 'agent.options', reqId: 'n', hostId: t.hostId, agent: 'pi' })
  await expect.poll(() => t.ui.ofType('agent.optionsResult').length).toBe(2)
  const modes = Object.fromEntries(t.ui.ofType('agent.optionsResult').map((m) => [m.reqId, m.permissionModes]))
  expect(modes).toEqual({ o: ['ask', 'auto', 'full-access'], n: [] })
  t.ui.ws.close()
})

test('파일 맡기기: 토큰, 이름, 크기를 확인한다', async () => {
  const t = await open()
  expect((await fetch(`${t.server.url}/api/v1/files?name=a`, { method: 'POST', body: 'x' })).status).toBe(401)
  expect((await t.call('POST', '/api/v1/files', 'x')).status).toBe(400)
  const big = await t.call('POST', '/api/v1/files?name=a', new Uint8Array(50 * 1024 * 1024 + 1))
  expect(big).toMatchObject({ status: 413, body: { code: 'bad_request' } })
  t.ui.ws.close()
})

test('맡은 파일은 개수와 합친 크기를 넘으면 받지 않는다', () => {
  const files = new HeldFiles()
  const many = Array.from({ length: 21 }, () => files.hold('a', Buffer.alloc(1)).id)
  expect(() => files.take(many)).toThrow(/20개/)
  const big = [40, 40].map((mb) => files.hold('a', Buffer.alloc(mb * 1024 * 1024)).id)
  expect(() => files.take(big)).toThrow(/64MB/)
})

test('기기에 올릴 이름에서 폴더와 제어 문자를 빼고 길이를 줄인다', () => {
  expect(safeName('C:\\a\\b\u0000.txt')).toBe('b.txt')
  expect(safeName('../..')).toBe('file')
  const long = safeName(`${'가'.repeat(300)}.png`)
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200)
  expect(long.endsWith('가.png')).toBe(true)
})

test('음성 경로는 그 기기의 받아쓰기로 넘기고 로그에 글을 남기지 않는다', async () => {
  const t = await open()
  const at = `/api/v1/hosts/${t.hostId}/speech`
  const id = '00000000-0000-4000-8000-000000000001'
  const post = (p: string, b: object) => t.call('POST', `${at}${p}`, JSON.stringify(b))
  expect((await t.call('GET', `${at}?lang=ko`)).body).toEqual({ enabled: false, models: [] })
  expect((await post('/use?lang=ko', { modelId: 'm1' })).body).toMatchObject({ enabled: true })
  expect((await post('/start', { id })).body).toEqual({ ok: true })
  expect((await post('/chunk', { id, seq: 0, audio: 'AAAA' })).body).toEqual({ text: '안녕' })
  expect((await post('/finish', { id })).body).toEqual({ text: '안녕하세요' })
  expect((await post('/chunk', { id, seq: -1, audio: 'AAAA' })).status).toBe(400)
  expect((await t.call('GET', '/api/v1/hosts/none/speech')).status).toBe(404)
  expect(t.did('speech.setup', 'speech.use', 'speech.chunk')).toEqual([
    ['speech.setup', 'ko'],
    ['speech.use', 'm1', 'ko'],
    ['speech.chunk', { id, seq: 0, audio: 'AAAA' }],
  ])
  expect(t.logs.join('\n')).not.toContain('안녕')
  t.ui.ws.close()
})

test('한 메시지의 즉시 전송은 첨부에도 적용되고 다음 요청은 다시 대기열을 쓴다', async () => {
  const t = await open({}, [...CAPS, 'agent-session.queued-messages.v2'])
  const base = { type: 'agent.send', hostId: t.hostId, sessionId: 's1' } as const
  t.ui.send({ ...base, reqId: 'now', text: 'first', immediate: true, files: [await t.hold('a.png', 'A')] })
  await expect.poll(() => t.ui.ofType('agent.done').length).toBe(1)
  t.ui.send({ ...base, reqId: 'later', text: 'second' })
  await expect.poll(() => t.ui.ofType('agent.done').length).toBe(2)
  expect(t.did('send')).toEqual([
    ['send', 's1', 0, 'first', ['/store/a.png']],
    ['send', 's1', 5, 'second', [], { queue: true }],
  ])
  t.ui.ws.close()
})
