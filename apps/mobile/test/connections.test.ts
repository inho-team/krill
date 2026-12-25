import { UNLOCK_HEADER, type Connection, type ConnectionResult, type ConnectionTerminal } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { RequestFailed, type Fetch } from '../src/connection/api'
import { connections, type Connections } from '../src/connection/connections'
import { translator } from '../src/i18n/text'
import { Unlock } from '../src/state/admin'
import {
  addressOf,
  connectionGroups,
  connectionJumps,
  connectionProblem,
  ServerOpening,
} from '../src/state/connections'
import { findJumps } from '../src/state/jump'

const t = translator('ko')
const conn = (id: string, more: Partial<Connection> = {}): Connection => ({
  id,
  name: id,
  kind: 'ssh',
  host: 'example.com',
  port: 22,
  user: 'me',
  auth: 'password',
  production: false,
  saved: { password: false, privateKey: false, passphrase: false },
  createdAt: 0,
  ...more,
})
const terminal = (connectionId: string, id = 't1'): ConnectionTerminal => ({
  connectionId,
  hostId: `ssh:${connectionId}`,
  terminalId: `ssh:${id}`,
  openedAt: 0,
})
const seen = { algorithm: 'ssh-ed25519', fingerprint: `SHA256:${'a'.repeat(43)}` }
const locked = () => new RequestFailed('refused', '잠김', 'locked', 403)
const prompt = (attempt = 'a1'): ConnectionResult => ({
  state: 'prompt',
  prompt: { attempt, connectionId: 'dev', kind: 'password', prompts: [{ prompt: '', echo: false }] },
})
const opened: ConnectionResult = { state: 'opened', terminal: terminal('dev') }

function setup(fresh = false) {
  const api = {
    snapshot: vi.fn<Connections['snapshot']>(async () => ({ connections: [], terminals: [] })),
    create: vi.fn<Connections['create']>(),
    update: vi.fn<Connections['update']>(),
    remove: vi.fn<Connections['remove']>(),
    open: vi.fn<Connections['open']>(async () => opened),
    answer: vi.fn<Connections['answer']>(async () => opened),
    trust: vi.fn<Connections['trust']>(async () => undefined),
  }
  const unlock = new Unlock(() => 0)
  return { api, unlock, o: new ServerOpening(api, 'dev', unlock, fresh) }
}

test('지문을 받아들이고 비밀번호에 답하면 열린다', async () => {
  const { api, o } = setup()
  api.open.mockResolvedValueOnce({ state: 'host_key', question: { kind: 'first', connectionId: 'dev', seen } })
  api.open.mockResolvedValueOnce(prompt())
  await o.start()
  expect(o.step.kind).toBe('host_key')
  await o.trust()
  expect(api.trust).toHaveBeenCalledWith('dev', seen, undefined)
  expect(o.step.kind).toBe('prompt')
  await o.answer(['pw'])
  expect(api.answer).toHaveBeenCalledWith({ attempt: 'a1', answers: ['pw'] }, undefined)
  expect(o.step).toEqual({ kind: 'opened', terminal: terminal('dev') })
})

test('잠겨 있으면 PIN을 받은 뒤 이어서 하고, 감춰져 있던 터미널이 있으면 새로 열지 않는다', async () => {
  const { api, unlock, o } = setup()
  api.open.mockRejectedValueOnce(locked())
  await o.start()
  expect(o.step.kind).toBe('locked')
  unlock.put({ token: 'tk', expiresAt: 1_000_000 })
  api.snapshot.mockResolvedValueOnce({
    connections: [],
    terminals: [terminal('other', 'x'), terminal('dev', 'old'), terminal('dev', 'new')],
  })
  await o.unlocked()
  expect(api.snapshot).toHaveBeenCalledWith('tk')
  expect(o.step).toEqual({ kind: 'opened', terminal: terminal('dev', 'new') })
  expect(api.open).toHaveBeenCalledTimes(1)

  // 새로 열기로 했으면 열린 것이 있어도 연다.
  const other = setup(true)
  other.api.open.mockRejectedValueOnce(locked())
  await other.o.start()
  other.unlock.put({ token: 'tk', expiresAt: 1_000_000 })
  await other.o.unlocked()
  expect(other.api.snapshot).not.toHaveBeenCalled()
  expect(other.api.open).toHaveBeenLastCalledWith('dev', expect.anything(), 'tk')
})

test('바뀐 키를 받다가 잠겨 있으면 PIN 뒤에 그 키를 받는다', async () => {
  const { api, unlock, o } = setup()
  const previous = { ...seen, fingerprint: `SHA256:${'b'.repeat(43)}` }
  api.open.mockResolvedValueOnce({
    state: 'host_key',
    question: { kind: 'changed', connectionId: 'jump', seen, previous },
  })
  await o.start()
  api.trust.mockRejectedValueOnce(locked())
  await o.trust()
  expect(o.step.kind).toBe('locked')
  unlock.put({ token: 'tk', expiresAt: 1_000_000 })
  await o.unlocked()
  expect(api.trust).toHaveBeenLastCalledWith('jump', seen, 'tk')
  expect(o.step.kind).toBe('opened')
})

test('물음을 보이다가 닫으면 그만둔다고 알린다', async () => {
  const { api, o } = setup()
  api.open.mockResolvedValueOnce(prompt())
  await o.start()
  o.leave()
  expect(api.answer).toHaveBeenCalledWith({ attempt: 'a1', answers: null })

  // 붙는 중에 닫았는데 뒤늦게 물음이 와도 같다.
  const late = setup()
  let reply!: (r: ConnectionResult) => void
  late.api.open.mockReturnValueOnce(new Promise((r) => (reply = r)))
  const going = late.o.start()
  late.o.leave()
  reply(prompt('a2'))
  await going
  expect(late.api.answer).toHaveBeenCalledWith({ attempt: 'a2', answers: null })
})

test('실패한 까닭을 보이고 다시 시작한다', async () => {
  const { api, o } = setup()
  api.open.mockResolvedValueOnce({ state: 'failed', connectionId: 'dev', failure: 'refused', message: '' })
  await o.start()
  expect(o.step).toEqual({ kind: 'failed', connectionId: 'dev', failure: 'refused' })
  api.open.mockResolvedValueOnce(prompt())
  await o.start()
  api.answer.mockRejectedValueOnce(new RequestFailed('refused', '끝난 물음', 'not_found', 404))
  await o.answer(['pw'])
  expect(o.step).toMatchObject({ kind: 'problem', expired: true })
  api.open.mockRejectedValueOnce(new RequestFailed('unreachable'))
  await o.start()
  expect(o.step).toMatchObject({ kind: 'problem', expired: false })
})

test('그룹별로 이름 순서로 묶고, 그룹이 없는 것은 끝에 둔다', () => {
  const groups = connectionGroups({
    connections: [
      conn('나'),
      conn('다', { group: '회사' }),
      conn('가', { group: '회사' }),
      conn('집', { group: '개인' }),
    ],
    terminals: [terminal('가')],
  })
  expect(groups.map((g) => [g.group, g.rows.map((r) => r.connection.id)])).toEqual([
    ['개인', ['집']],
    ['회사', ['가', '다']],
    ['', ['나']],
  ])
  expect(groups[1]!.rows[0]!.terminals).toHaveLength(1)
})

test('빠른 이동에서 이름, 주소, 그룹으로 찾는다', () => {
  const items = connectionJumps([conn('dev', { name: '개발', group: 'work', port: 2222 }), conn('b')])
  expect(items[0]!.detail).toBe('me@example.com:2222')
  expect(findJumps(items, 'work').map((x) => x.to)).toEqual([{ kind: 'server', id: 'dev' }])
  expect(addressOf(conn('b'))).toBe('me@example.com')
})

test('실패한 까닭의 문구', () => {
  const say = (...a: ConstructorParameters<typeof RequestFailed>) => connectionProblem(t, new RequestFailed(...a))
  expect(say('unreachable')).toBe(t('knowledge.error.offline'))
  expect(say('unreachable', undefined, undefined, 404)).toBe(t('ssh.unsupported'))
  expect(say('refused', '포트가 틀렸다', 'bad_request', 400)).toBe('포트가 틀렸다')
  expect(say('refused', '없다', 'not_found', 404)).toBe(t('ssh.notFound'))
  expect(() => connectionProblem(t, new TypeError('버그'))).toThrow('버그')
})

test('잠금을 푼 표는 머리말로만 보낸다', async () => {
  const doFetch = vi.fn<Fetch>(async () => Response.json({ ok: true }))
  const api = connections(doFetch, { origin: 'http://pc', token: 'device', deviceId: 'd' } as never)
  await api.remove('tk', 'a/b')
  const [url, init] = doFetch.mock.calls[0]!
  expect(url).toBe('http://pc/api/v1/connections/a%2Fb')
  expect(init).toMatchObject({ method: 'DELETE', headers: { [UNLOCK_HEADER]: 'tk', authorization: 'Bearer device' } })
  doFetch.mockResolvedValueOnce(Response.json({ connections: [], terminals: [] }))
  await api.snapshot()
  expect(doFetch.mock.calls[1]![1]!.headers).not.toHaveProperty(UNLOCK_HEADER)
})
