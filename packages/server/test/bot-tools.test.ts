import { Hono } from 'hono'
import { TOOL_KEEP_VERSIONS, ToolRefused, type BotToolsSnapshot, type ToolFiles } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { startPitterServer } from '../src/index.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'
import { BotTools, mountBotTools, mountToolCliRoutes, ToolActionRefused, toolHash } from '../src/channels/bot-tools.js'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { LookupError } from '../src/shared/errors.js'
import { TeamsService } from '../src/teams/teams.js'
import { tempStore } from './temp-store.js'

const folder = (body = 'console.log(1)', over: Record<string, unknown> = {}): ToolFiles => ({
  'tool.json': JSON.stringify({
    name: 'pr-summary',
    description: 'PR 본문 초안을 만든다.',
    usage: 'pr-summary [--base 브랜치]',
    run: ['node', 'main.mjs'],
    ...over,
  }),
  'main.mjs': body,
})
const rig = () => {
  const store = tempStore()
  const names: Record<string, string> = { m1: '서하', m2: '도윤', m3: '지우' }
  return {
    store,
    tools: new BotTools(
      store,
      () => 100,
      (id) => names[id],
    ),
  }
}
const only = (tools: BotTools) => tools.snapshot().tools[0]!
const approve = (tools: BotTools, n: number) => {
  const t = only(tools)
  tools.act({ kind: 'approve', id: t.id, n, hash: t.versions.find((v) => v.n === n)!.hash })
}

test('올린 판은 승인 전에 실행되지 않고, 본 내용의 해시로만 승인된다', () => {
  const { tools } = rig()
  const saved = tools.save('m1', folder())
  expect(saved).toMatchObject({ n: 1, same: false, tool: { state: 'pending', runnable: false, approved: null } })
  expect(() => tools.runnable('m1', 'pr-summary')).toThrow(/아직 승인된 판이 없다/)
  const t = only(tools)
  expect(() => tools.act({ kind: 'approve', id: t.id, n: 1, hash: 'a'.repeat(64) })).toThrow(ToolActionRefused)
  expect(only(tools).approved).toBeNull()
  approve(tools, 1)
  const run = tools.runnable('m1', 'pr-summary')
  expect(run).toMatchObject({ name: 'pr-summary', n: 1, run: ['node', 'main.mjs'], files: folder() })
  expect(run.hash).toBe(toolHash(folder()))
  expect(tools.show('m1', 'pr-summary')).toMatchObject({ state: 'approved', runnable: true, approved: 1 })
})

test('고친 판이 대기 중이면 앞의 승인 판이 실행되고, 대기 판은 하나만 둔다', () => {
  const { tools } = rig()
  tools.save('m1', folder())
  approve(tools, 1)
  expect(tools.save('m1', folder())).toMatchObject({ same: true, n: 1 })
  expect(only(tools).versions).toHaveLength(1)
  expect(tools.save('m1', folder('console.log(2)'))).toMatchObject({ n: 2, same: false, tool: { pending: 2 } })
  expect(tools.runnable('m1', 'pr-summary').n).toBe(1)
  expect(tools.source('m1', 'pr-summary').n).toBe(2)
  // 다시 올리면 앞의 대기 판을 덮는다. 번호는 다시 쓰지 않는다.
  expect(tools.save('m1', folder('console.log(3)')).n).toBe(3)
  expect(only(tools).versions.map((v) => [v.n, v.state])).toEqual([
    [1, 'approved'],
    [3, 'pending'],
  ])
  expect(tools.filesOf(only(tools).id, 2)).toBeUndefined()
  // 그 사이 바뀐 판은 옛 번호로 승인하지 못한다.
  expect(() => tools.act({ kind: 'approve', id: only(tools).id, n: 2, hash: toolHash(folder()) })).toThrow(
    ToolActionRefused,
  )
  approve(tools, 3)
  expect(tools.runnable('m1', 'pr-summary')).toMatchObject({ n: 3, files: folder('console.log(3)') })
  // 승인된 내용으로 되돌려 올리면 대기 판을 거둔다.
  tools.save('m1', folder('console.log(4)'))
  expect(tools.save('m1', folder('console.log(3)'))).toMatchObject({ same: true, n: 3 })
  expect(only(tools).pending).toBeNull()
})

test('거절, 끄기, 지우기', () => {
  const { tools, store } = rig()
  tools.save('m1', folder())
  tools.act({ kind: 'reject', id: only(tools).id, n: 1, reason: '네트워크 호출을 빼 주세요' })
  expect(tools.show('m1', 'pr-summary')).toMatchObject({ state: 'rejected', reason: '네트워크 호출을 빼 주세요' })
  expect(() => tools.runnable('m1', 'pr-summary')).toThrow(/거절했다\(네트워크 호출을 빼 주세요\)/)
  tools.save('m1', folder('console.log(2)'))
  approve(tools, 2)
  tools.act({ kind: 'off', id: only(tools).id, off: true })
  expect(() => tools.runnable('m1', 'pr-summary')).toThrow(/꺼 둔 도구/)
  expect(tools.show('m1', 'pr-summary')).toMatchObject({ state: 'off', runnable: false })
  tools.act({ kind: 'off', id: only(tools).id, off: false })
  expect(tools.runnable('m1', 'pr-summary').n).toBe(2)
  // 다시 열어도 같다.
  const again = new BotTools(store)
  expect(again.runnable('m1', 'pr-summary').files).toEqual(folder('console.log(2)'))
  again.act({ kind: 'delete', id: only(again).id })
  expect(again.snapshot().tools).toEqual([])
  expect(store.botTools.list()).toEqual([])
  expect(store.botToolVersions.list()).toEqual([])
  expect(() => again.act({ kind: 'delete', id: 'x' })).toThrow(ToolActionRefused)
})

test('다른 봇의 도구는 보이지 않고, 같은 이름을 따로 가진다', () => {
  const { tools } = rig()
  tools.save('m1', folder())
  expect(tools.list('m2')).toEqual([])
  expect(() => tools.show('m2', 'pr-summary')).toThrow(LookupError)
  expect(() => tools.runnable('m2', 'pr-summary')).toThrow(/쓸 수 있는 도구에 없다/)
  expect(() => tools.show('m1', '../x')).toThrow(/도구 이름이 아니다/)
  tools.save('m2', folder('other'))
  expect(tools.snapshot().tools.map((t) => t.ownerId)).toEqual(['m1', 'm2'])
})

test('받을 수 없는 폴더는 이유와 함께 거절한다', () => {
  const { tools } = rig()
  const bad: [ToolFiles, RegExp][] = [
    [{ 'main.mjs': '' }, /tool\.json is missing/],
    [{ ...folder(), '../x.sh': '' }, /Path not allowed/],
    [{ ...folder(), '/etc/x': '' }, /Path not allowed/],
    [{ ...folder(), '.env': 'A=1' }, /Path not allowed/],
    [{ ...folder(), 'Main.mjs': '' }, /differ only in case/],
    [{ ...folder(), 'a.bin': 'a\0b' }, /Not a text file/],
    [{ ...folder(), 'key.txt': 'ghp_' + 'a'.repeat(36) }, /token or key/],
    [{ ...folder(), 'big.txt': 'x'.repeat(257 * 1024) }, /256KB/],
    [folder('', { run: ['/bin/sh', '-c', 'x'] }), /run/],
    [folder('', { run: [] }), /run/],
    [folder('', { name: 'Bad Name' }), /name/],
    [folder('', { extra: 1 }), /tool\.json/],
    [{ ...folder(), 'tool.json': '{' }, /is not JSON/],
    [Object.fromEntries([...Array(33).keys()].map((i) => [`f${i}.txt`, ''])), /More than 32 files/],
  ]
  for (const [files, why] of bad) expect(() => tools.save('m1', files), String(why)).toThrow(why)
  for (const [files] of bad) expect(() => tools.save('m1', files)).toThrow(ToolRefused)
  expect(tools.snapshot().tools).toEqual([])
})

test('지난 판은 정해진 수만 남기고 실행되는 판은 지우지 않는다', () => {
  const { tools, store } = rig()
  tools.save('m1', folder('v1'))
  approve(tools, 1)
  for (let i = 2; i <= TOOL_KEEP_VERSIONS + 3; i++) {
    tools.save('m1', folder(`v${i}`))
    tools.act({ kind: 'reject', id: only(tools).id, n: i })
  }
  const t = only(tools)
  expect(t.versions).toHaveLength(TOOL_KEEP_VERSIONS)
  expect(t.versions[0]!.n).toBe(1)
  expect(store.botToolVersions.list()).toHaveLength(TOOL_KEEP_VERSIONS)
  expect(tools.runnable('m1', 'pr-summary').files).toEqual(folder('v1'))
})

test('안내에는 승인된 도구만 적고 승인하는 법은 적지 않는다', () => {
  const { tools } = rig()
  expect(tools.guide('m1')).toContain('pitter skills get pitter-tools')
  expect(tools.guide('m1')).not.toContain('pr-summary')
  tools.save('m1', folder())
  expect(tools.guide('m1')).not.toContain('pr-summary')
  approve(tools, 1)
  expect(tools.guide('m1')).toContain('- pr-summary: PR 본문 초안을 만든다. (사용법: pr-summary [--base 브랜치])')
  expect(tools.guide('m2')).not.toContain('pr-summary')
  expect(tools.guide('m1')).toContain('승인은 사용자만')
})

test('팀원을 지우면 도구는 소유자 없이 남는다', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const tools = new BotTools(store)
  teams.on('memberDeleted', (id: string) => tools.dropOwner(id))
  const id = teams.createMember({ name: '팀원', engine: 'codex' }).members[0]!.id
  tools.save(id, folder())
  teams.deleteMember(id)
  expect(only(tools).ownerId).toBeNull()
  expect(new BotTools(store).snapshot().tools[0]!.ownerId).toBeNull()
  expect(tools.list(id)).toEqual([])
})

test('배정받은 봇은 실행만 하고, 고치기와 대기 판은 만든 봇의 것이다', () => {
  const { tools } = rig()
  tools.save('m1', folder())
  const id = only(tools).id
  expect(() => tools.act({ kind: 'share', id, memberId: 'm1', on: true })).toThrow(/배정할 팀원/)
  expect(() => tools.act({ kind: 'share', id, memberId: 'nobody', on: true })).toThrow(/배정할 팀원/)
  tools.act({ kind: 'share', id, memberId: 'm2', on: true })
  tools.act({ kind: 'share', id, memberId: 'm2', on: true })
  expect(only(tools).sharedWith).toEqual(['m2'])
  // 승인 전에는 배정받아도 실행되지 않는다.
  expect(() => tools.runnable('m2', 'pr-summary')).toThrow(/만든 봇의 도구를 사용자가/)
  approve(tools, 1)
  tools.save('m1', folder('console.log(2)'))
  expect(tools.list('m2')).toEqual([
    expect.objectContaining({ ref: 'pr-summary', owner: '서하', runnable: true, approved: 1, pending: null }),
  ])
  expect(tools.runnable('m2', 'pr-summary')).toMatchObject({ n: 1, files: folder() })
  expect(() => tools.source('m2', 'pr-summary')).toThrow(/만든 봇만 받아서 고친다/)
  expect(tools.guide('m2')).toContain('- pr-summary [서하이 만듦]: PR 본문 초안을 만든다.')
  expect(tools.list('m3')).toEqual([])
  expect(() => tools.runnable('m3', 'pr-summary')).toThrow(/쓸 수 있는 도구에 없다/)
  // 같은 이름으로 올리면 배정받은 도구를 고치지 않고 자기 도구가 생긴다.
  tools.save('m2', folder('mine'))
  expect(tools.snapshot().tools.map((t) => [t.ownerId, t.versions.length])).toEqual([
    ['m1', 2],
    ['m2', 1],
  ])
  // 이름만 쓰면 내 도구가 먼저다. 배정받은 것은 ID로 가린다.
  expect(() => tools.runnable('m2', 'pr-summary')).toThrow(/아직 승인된 판이 없다\. 사용자가/)
  const ref = `pr-summary@${id.slice(0, 8)}`
  expect(tools.list('m2').map((t) => t.ref)).toEqual(['pr-summary', ref])
  expect(tools.runnable('m2', ref).files).toEqual(folder())
  expect(() => tools.runnable('m2', 'pr-summary@00000000')).toThrow(/쓸 수 있는 도구에 없다/)
  tools.act({ kind: 'share', id, memberId: 'm2', on: false })
  expect(() => tools.runnable('m2', ref)).toThrow(/쓸 수 있는 도구에 없다/)
})

test('같은 이름을 둘 배정받으면 고르게 한다', () => {
  const { tools } = rig()
  tools.save('m1', folder('a'))
  tools.save('m2', folder('b'))
  const [a, b] = tools.snapshot().tools
  for (const t of [a!, b!]) {
    tools.act({ kind: 'approve', id: t.id, n: 1, hash: t.versions[0]!.hash })
    tools.act({ kind: 'share', id: t.id, memberId: 'm3', on: true })
  }
  expect(() => tools.runnable('m3', 'pr-summary')).toThrow(/같은 이름의 도구를 여럿 배정받았다/)
  expect(tools.runnable('m3', `pr-summary@${b!.id.slice(0, 8)}`).files).toEqual(folder('b'))
  expect(tools.guide('m3')).toContain(`- pr-summary@${a!.id.slice(0, 8)} [서하이 만듦]`)
})

test('전에 승인한 판으로만 되돌린다', () => {
  const { tools } = rig()
  tools.save('m1', folder('v1'))
  approve(tools, 1)
  tools.save('m1', folder('v2'))
  approve(tools, 2)
  tools.save('m1', folder('v3'))
  tools.act({ kind: 'reject', id: only(tools).id, n: 3 })
  tools.save('m1', folder('v4'))
  const id = only(tools).id
  for (const n of [2, 3, 4, 9]) expect(() => tools.act({ kind: 'restore', id, n }), String(n)).toThrow(/되돌릴 수 없는/)
  tools.act({ kind: 'restore', id, n: 1 })
  expect(only(tools)).toMatchObject({ approved: 1, pending: 4 })
  expect(tools.runnable('m1', 'pr-summary').files).toEqual(folder('v1'))
  // 되돌린 뒤 같은 내용을 올리면 대기 판을 거둔다.
  expect(tools.save('m1', folder('v1'))).toMatchObject({ same: true, n: 1 })
})

test('팀원을 지우면 배정을 거두고, 주인 없는 도구는 다른 봇에게 넘긴다', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const tools = new BotTools(store, Date.now, (id) => teams.snapshot().members.find((m) => m.id === id)?.name)
  teams.on('memberDeleted', (id: string) => tools.dropOwner(id))
  // 비서가 늘 목록 끝에 있다.
  const [a, b, c] = ['가', '나', '다'].map((name) => teams.createMember({ name, engine: 'codex' }).members.at(-2)!.id)
  tools.save(a!, folder())
  tools.save(c!, folder('other'))
  const [mine, theirs] = tools.snapshot().tools
  tools.act({ kind: 'approve', id: mine!.id, n: 1, hash: mine!.versions[0]!.hash })
  tools.act({ kind: 'share', id: mine!.id, memberId: b!, on: true })
  tools.act({ kind: 'share', id: theirs!.id, memberId: a!, on: true })
  expect(() => tools.act({ kind: 'transfer', id: mine!.id, ownerId: b! })).toThrow(/주인이 있는/)
  teams.deleteMember(a!)
  const [orphan, kept] = tools.snapshot().tools
  expect(orphan).toMatchObject({ ownerId: null, sharedWith: [b] })
  expect(kept!.sharedWith).toEqual([])
  // 배정받은 봇은 계속 쓴다.
  expect(tools.runnable(b!, 'pr-summary').n).toBe(1)
  expect(tools.list(b!)[0]).toMatchObject({ owner: '' })
  expect(() => tools.act({ kind: 'transfer', id: orphan!.id, ownerId: c! })).toThrow(/같은 이름의 도구/)
  expect(() => tools.act({ kind: 'transfer', id: orphan!.id, ownerId: a! })).toThrow(/넘겨받을 팀원/)
  tools.act({ kind: 'transfer', id: orphan!.id, ownerId: b! })
  expect(new BotTools(store).snapshot().tools.find((t) => t.id === orphan!.id)).toMatchObject({
    ownerId: b,
    sharedWith: [],
    approved: 1,
  })
  expect(tools.source(b!, 'pr-summary').n).toBe(1)
})

function cliApp(tools: BotTools, caller: CliCaller) {
  const app = new Hono<{ Variables: { caller: CliCaller } }>()
  app.use('*', async (c, next) => {
    c.set('caller', caller)
    await next()
  })
  mountToolCliRoutes(app, tools, async (c, me) => (c.hostId === 'h1' && me === 's-bot' ? 'm1' : undefined))
  app.onError((e, c) =>
    e instanceof LookupError ? c.json({ message: e.message }, e.status as 400) : c.json({ message: 'x' }, 500),
  )
  const ask = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    })
    const text = await r.text()
    return { status: r.status, body: (text.startsWith('{') ? JSON.parse(text) : {}) as Record<string, unknown> }
  }
  return ask
}

test('명령 경로는 이 컴퓨터의 봇 세션만 받고, 승인하는 길이 없다', async () => {
  const { tools } = rig()
  const local = { hostId: 'h1', local: true, everywhere: true }
  const ask = cliApp(tools, local)
  expect((await ask('POST', '/tools', { me: 's-other', files: folder() })).status).toBe(403)
  expect((await ask('GET', '/tools')).status).toBe(403)
  expect((await ask('POST', '/tools', { me: 's-bot' })).status).toBe(400)
  expect((await ask('POST', '/tools', { me: 's-bot', files: { 'x.txt': '' } })).body.message).toMatch(/tool\.json/)
  const saved = await ask('POST', '/tools', { me: 's-bot', files: folder() })
  expect(saved.body).toMatchObject({ n: 1, same: false, tool: { name: 'pr-summary', state: 'pending' } })
  expect((await ask('GET', '/tools?me=s-bot')).body.tools).toHaveLength(1)
  expect((await ask('GET', '/tools/pr-summary/run?me=s-bot')).status).toBe(403)
  expect((await ask('GET', '/tools/pr-summary/source?me=s-bot')).body.files).toEqual(folder())
  for (const path of ['/tools/pr-summary/approve', '/tools/pr-summary'])
    expect((await ask('POST', path, { me: 's-bot' })).status).toBe(404)
  approve(tools, 1)
  expect((await ask('GET', '/tools/pr-summary/run?me=s-bot')).body).toMatchObject({ n: 1, hash: toolHash(folder()) })
  // 다른 기기에서 온 명령은 아직 받지 않는다.
  const far = cliApp(tools, { hostId: 'h1', local: false, everywhere: true })
  expect((await far('GET', '/tools?me=s-bot')).status).toBe(403)
})

test('화면 경로: 파일을 읽고 승인한다. 폰에서는 관리 잠금을 풀어야 바꾼다', async () => {
  const { tools } = rig()
  tools.save('m1', folder())
  // 폰은 관리 잠금을 풀었을 때만 바꾼다.
  let unlocked = false
  const make = (phone: boolean) => {
    const app = new Hono()
    mountBotTools(app, tools, phone ? () => unlocked : undefined)
    return async (method: string, path: string, body?: unknown) => {
      const r = await app.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: (await r.json()) as Record<string, unknown> }
    }
  }
  const mac = make(false)
  const snap = (await mac('GET', '/api/v1/bot-tools')).body as BotToolsSnapshot
  const t = snap.tools[0]!
  expect(JSON.stringify(snap)).not.toContain('console.log')
  expect((await mac('GET', `/api/v1/bot-tools?revision=${snap.revision}`)).body).toBeNull()
  expect((await mac('GET', `/api/v1/bot-tools/${t.id}/versions/1/files`)).body.files).toEqual(folder())
  expect((await mac('GET', `/api/v1/bot-tools/${t.id}/versions/9/files`)).status).toBe(404)
  const action = { kind: 'approve', id: t.id, n: 1, hash: t.versions[0]!.hash }
  const phone = make(true)
  expect((await phone('GET', '/api/v1/bot-tools')).status).toBe(200)
  const locked = await phone('POST', '/api/v1/bot-tools', action)
  expect([locked.status, locked.body.code]).toEqual([403, 'locked'])
  expect(only(tools).approved).toBeNull()
  unlocked = true
  expect((await phone('POST', '/api/v1/bot-tools', { kind: 'off', id: t.id, off: true })).status).toBe(200)
  expect((await mac('POST', '/api/v1/bot-tools', { kind: 'off', id: t.id, off: false })).status).toBe(200)
  expect((await mac('POST', '/api/v1/bot-tools', { kind: 'approve', id: t.id })).status).toBe(400)
  const done = await mac('POST', '/api/v1/bot-tools', action)
  expect((done.body as unknown as BotToolsSnapshot).tools[0]).toMatchObject({ approved: 1, pending: null })
  expect((await mac('POST', '/api/v1/bot-tools', action)).status).toBe(400)
})

test('서버 전체: 채널이 연 봇 세션이 도구를 올리고, 화면에서 승인한 뒤 실행할 판을 받는다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-tools-'))
  const orca = fakeOrca()
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    orca: orca.deps,
    log: () => {},
  })
  onTestFinished(async () => {
    await server.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const conn = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }
  const ask = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(server.url + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  const ui = (method: string, path: string, body?: unknown) => ask(TOKEN, method, path, body)
  const cli = (method: string, path: string, body?: unknown) => ask(conn.token, method, `/cli/v1${path}`, body)
  const hostId = (await ui('POST', '/api/v1/hosts/local', { name: 'mac' })).body.id as string
  const added = await ui('POST', '/api/v1/members', { name: '서하', engine: 'claude' })
  const memberId = (added.body.members as { id: string }[])[0]!.id
  // 워크트리를 붙인 개인 대화가 봇의 세션을 연다.
  const posted = await ui('POST', '/api/v1/channels', {
    kind: 'post',
    id: randomUUID(),
    roomId: `dm:${memberId}`,
    text: '도구를 만들어 줘',
    dmRef: { hostId, worktreeId: 'r1::/p/krill' },
  })
  expect(posted.status).toBe(200)
  await vi.waitFor(() => expect(orca.agentCalls.some((c) => c.method === 'sendToAgent')).toBe(true))
  const sent = orca.agentCalls.find((c) => c.method === 'sendToAgent')!.args[0] as { id: string; text: string }
  expect(sent.text).toContain('pitter skills get pitter-tools')
  const me = sent.id

  expect((await cli('POST', '/tools', { me: 'someone-else', files: folder() })).status).toBe(403)
  expect((await cli('POST', '/tools', { me, files: folder() })).body).toMatchObject({ n: 1, same: false })
  expect((await cli('GET', `/tools/pr-summary/run?me=${me}`)).status).toBe(403)
  // 명령 토큰으로는 승인 경로에 닿지 못한다.
  const snap = (await ui('GET', '/api/v1/bot-tools')).body as BotToolsSnapshot
  const action = { kind: 'approve', id: snap.tools[0]!.id, n: 1, hash: snap.tools[0]!.versions[0]!.hash }
  expect((await ask(conn.token, 'POST', '/api/v1/bot-tools', action)).status).toBe(401)
  expect(snap.tools[0]).toMatchObject({ ownerId: memberId, name: 'pr-summary', pending: 1 })
  expect((await ui('POST', '/api/v1/bot-tools', action)).status).toBe(200)
  expect((await cli('GET', `/tools/pr-summary/run?me=${me}`)).body).toMatchObject({ n: 1, files: folder() })
  expect((await cli('GET', `/tools?me=${me}`)).body.tools).toMatchObject([{ name: 'pr-summary', runnable: true }])
})
