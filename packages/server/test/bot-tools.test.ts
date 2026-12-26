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
    description: 'Drafts the body of a PR.',
    usage: 'pr-summary [--base branch]',
    run: ['node', 'main.mjs'],
    ...over,
  }),
  'main.mjs': body,
})
const rig = () => {
  const store = tempStore()
  const names: Record<string, string> = { m1: 'Seoha', m2: 'Doyun', m3: 'Jiwoo' }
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

test('an uploaded version does not run before approval, and is approved only by the hash of what was seen', () => {
  const { tools } = rig()
  const saved = tools.save('m1', folder())
  expect(saved).toMatchObject({ n: 1, same: false, tool: { state: 'pending', runnable: false, approved: null } })
  expect(() => tools.runnable('m1', 'pr-summary')).toThrow(/no approved version yet/)
  const t = only(tools)
  expect(() => tools.act({ kind: 'approve', id: t.id, n: 1, hash: 'a'.repeat(64) })).toThrow(ToolActionRefused)
  expect(only(tools).approved).toBeNull()
  approve(tools, 1)
  const run = tools.runnable('m1', 'pr-summary')
  expect(run).toMatchObject({ name: 'pr-summary', n: 1, run: ['node', 'main.mjs'], files: folder() })
  expect(run.hash).toBe(toolHash(folder()))
  expect(tools.show('m1', 'pr-summary')).toMatchObject({ state: 'approved', runnable: true, approved: 1 })
})

test('while a changed version waits, the earlier approved one runs, and only one waiting version is kept', () => {
  const { tools } = rig()
  tools.save('m1', folder())
  approve(tools, 1)
  expect(tools.save('m1', folder())).toMatchObject({ same: true, n: 1 })
  expect(only(tools).versions).toHaveLength(1)
  expect(tools.save('m1', folder('console.log(2)'))).toMatchObject({ n: 2, same: false, tool: { pending: 2 } })
  expect(tools.runnable('m1', 'pr-summary').n).toBe(1)
  expect(tools.source('m1', 'pr-summary').n).toBe(2)
  // Uploading again replaces the waiting version. Numbers are not reused.
  expect(tools.save('m1', folder('console.log(3)')).n).toBe(3)
  expect(only(tools).versions.map((v) => [v.n, v.state])).toEqual([
    [1, 'approved'],
    [3, 'pending'],
  ])
  expect(tools.filesOf(only(tools).id, 2)).toBeUndefined()
  // A version that changed in the meantime cannot be approved by its old number.
  expect(() => tools.act({ kind: 'approve', id: only(tools).id, n: 2, hash: toolHash(folder()) })).toThrow(
    ToolActionRefused,
  )
  approve(tools, 3)
  expect(tools.runnable('m1', 'pr-summary')).toMatchObject({ n: 3, files: folder('console.log(3)') })
  // Uploading the approved content again withdraws the waiting version.
  tools.save('m1', folder('console.log(4)'))
  expect(tools.save('m1', folder('console.log(3)'))).toMatchObject({ same: true, n: 3 })
  expect(only(tools).pending).toBeNull()
})

test('reject, turn off and delete', () => {
  const { tools, store } = rig()
  tools.save('m1', folder())
  tools.act({ kind: 'reject', id: only(tools).id, n: 1, reason: 'Please remove the network call' })
  expect(tools.show('m1', 'pr-summary')).toMatchObject({ state: 'rejected', reason: 'Please remove the network call' })
  expect(() => tools.runnable('m1', 'pr-summary')).toThrow(/refused it \(Please remove the network call\)/)
  tools.save('m1', folder('console.log(2)'))
  approve(tools, 2)
  tools.act({ kind: 'off', id: only(tools).id, off: true })
  expect(() => tools.runnable('m1', 'pr-summary')).toThrow(/turned this tool off/)
  expect(tools.show('m1', 'pr-summary')).toMatchObject({ state: 'off', runnable: false })
  tools.act({ kind: 'off', id: only(tools).id, off: false })
  expect(tools.runnable('m1', 'pr-summary').n).toBe(2)
  // The same after reopening.
  const again = new BotTools(store)
  expect(again.runnable('m1', 'pr-summary').files).toEqual(folder('console.log(2)'))
  again.act({ kind: 'delete', id: only(again).id })
  expect(again.snapshot().tools).toEqual([])
  expect(store.botTools.list()).toEqual([])
  expect(store.botToolVersions.list()).toEqual([])
  expect(() => again.act({ kind: 'delete', id: 'x' })).toThrow(ToolActionRefused)
})

test('tools of another bot are not visible, and each bot can have its own tool of the same name', () => {
  const { tools } = rig()
  tools.save('m1', folder())
  expect(tools.list('m2')).toEqual([])
  expect(() => tools.show('m2', 'pr-summary')).toThrow(LookupError)
  expect(() => tools.runnable('m2', 'pr-summary')).toThrow(/not among the tools you can use/)
  expect(() => tools.show('m1', '../x')).toThrow(/not a tool name/i)
  tools.save('m2', folder('other'))
  expect(tools.snapshot().tools.map((t) => t.ownerId)).toEqual(['m1', 'm2'])
})

test('rejects an unacceptable folder with the reason', () => {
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

test('keeps only a fixed number of past versions and never deletes the one that runs', () => {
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

test('the guide lists only approved tools and does not say how to approve', () => {
  const { tools } = rig()
  expect(tools.guide('m1')).toContain('pitter skills get pitter-tools')
  expect(tools.guide('m1')).not.toContain('pr-summary')
  tools.save('m1', folder())
  expect(tools.guide('m1')).not.toContain('pr-summary')
  approve(tools, 1)
  expect(tools.guide('m1')).toContain('- pr-summary: Drafts the body of a PR. (usage: pr-summary [--base branch])')
  expect(tools.guide('m2')).not.toContain('pr-summary')
  expect(tools.guide('m1')).toContain('Only the user approves tools')
})

test('deleting a member leaves the tools without an owner', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const tools = new BotTools(store)
  teams.on('memberDeleted', (id: string) => tools.dropOwner(id))
  const id = teams.createMember({ name: 'Member', engine: 'codex' }).members[0]!.id
  tools.save(id, folder())
  teams.deleteMember(id)
  expect(only(tools).ownerId).toBeNull()
  expect(new BotTools(store).snapshot().tools[0]!.ownerId).toBeNull()
  expect(tools.list(id)).toEqual([])
})

test('an assigned bot can only run the tool; changes and waiting versions belong to the bot that made it', () => {
  const { tools } = rig()
  tools.save('m1', folder())
  const id = only(tools).id
  expect(() => tools.act({ kind: 'share', id, memberId: 'm1', on: true })).toThrow(/members to assign/)
  expect(() => tools.act({ kind: 'share', id, memberId: 'nobody', on: true })).toThrow(/members to assign/)
  tools.act({ kind: 'share', id, memberId: 'm2', on: true })
  tools.act({ kind: 'share', id, memberId: 'm2', on: true })
  expect(only(tools).sharedWith).toEqual(['m2'])
  // Before approval it does not run even when assigned.
  expect(() => tools.runnable('m2', 'pr-summary')).toThrow(/under the bot that made it/)
  approve(tools, 1)
  tools.save('m1', folder('console.log(2)'))
  expect(tools.list('m2')).toEqual([
    expect.objectContaining({ ref: 'pr-summary', owner: 'Seoha', runnable: true, approved: 1, pending: null }),
  ])
  expect(tools.runnable('m2', 'pr-summary')).toMatchObject({ n: 1, files: folder() })
  expect(() => tools.source('m2', 'pr-summary')).toThrow(/Only the bot that made it can fetch and change it/)
  expect(tools.guide('m2')).toContain('- pr-summary [made by Seoha]: Drafts the body of a PR.')
  expect(tools.list('m3')).toEqual([])
  expect(() => tools.runnable('m3', 'pr-summary')).toThrow(/not among the tools you can use/)
  // Uploading under the same name creates its own tool instead of changing the assigned one.
  tools.save('m2', folder('mine'))
  expect(tools.snapshot().tools.map((t) => [t.ownerId, t.versions.length])).toEqual([
    ['m1', 2],
    ['m2', 1],
  ])
  // The bare name means my own tool first. An assigned one is told apart by ID.
  expect(() => tools.runnable('m2', 'pr-summary')).toThrow(/no approved version yet\. The user/)
  const ref = `pr-summary@${id.slice(0, 8)}`
  expect(tools.list('m2').map((t) => t.ref)).toEqual(['pr-summary', ref])
  expect(tools.runnable('m2', ref).files).toEqual(folder())
  expect(() => tools.runnable('m2', 'pr-summary@00000000')).toThrow(/not among the tools you can use/)
  tools.act({ kind: 'share', id, memberId: 'm2', on: false })
  expect(() => tools.runnable('m2', ref)).toThrow(/not among the tools you can use/)
})

test('asks to choose when two tools of the same name are assigned', () => {
  const { tools } = rig()
  tools.save('m1', folder('a'))
  tools.save('m2', folder('b'))
  const [a, b] = tools.snapshot().tools
  for (const t of [a!, b!]) {
    tools.act({ kind: 'approve', id: t.id, n: 1, hash: t.versions[0]!.hash })
    tools.act({ kind: 'share', id: t.id, memberId: 'm3', on: true })
  }
  expect(() => tools.runnable('m3', 'pr-summary')).toThrow(/several tools with the same name are assigned/)
  expect(tools.runnable('m3', `pr-summary@${b!.id.slice(0, 8)}`).files).toEqual(folder('b'))
  expect(tools.guide('m3')).toContain(`- pr-summary@${a!.id.slice(0, 8)} [made by Seoha]`)
})

test('restores only to a version approved before', () => {
  const { tools } = rig()
  tools.save('m1', folder('v1'))
  approve(tools, 1)
  tools.save('m1', folder('v2'))
  approve(tools, 2)
  tools.save('m1', folder('v3'))
  tools.act({ kind: 'reject', id: only(tools).id, n: 3 })
  tools.save('m1', folder('v4'))
  const id = only(tools).id
  for (const n of [2, 3, 4, 9])
    expect(() => tools.act({ kind: 'restore', id, n }), String(n)).toThrow(/cannot be restored/)
  tools.act({ kind: 'restore', id, n: 1 })
  expect(only(tools)).toMatchObject({ approved: 1, pending: 4 })
  expect(tools.runnable('m1', 'pr-summary').files).toEqual(folder('v1'))
  // Uploading the same content after restoring withdraws the waiting version.
  expect(tools.save('m1', folder('v1'))).toMatchObject({ same: true, n: 1 })
})

test('deleting a member removes its assignments, and a tool without an owner can be handed to another bot', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const tools = new BotTools(store, Date.now, (id) => teams.snapshot().members.find((m) => m.id === id)?.name)
  teams.on('memberDeleted', (id: string) => tools.dropOwner(id))
  // The assistant is always at the end of the list.
  const [a, b, c] = ['Ana', 'Ben', 'Cho'].map(
    (name) => teams.createMember({ name, engine: 'codex' }).members.at(-2)!.id,
  )
  tools.save(a!, folder())
  tools.save(c!, folder('other'))
  const [mine, theirs] = tools.snapshot().tools
  tools.act({ kind: 'approve', id: mine!.id, n: 1, hash: mine!.versions[0]!.hash })
  tools.act({ kind: 'share', id: mine!.id, memberId: b!, on: true })
  tools.act({ kind: 'share', id: theirs!.id, memberId: a!, on: true })
  expect(() => tools.act({ kind: 'transfer', id: mine!.id, ownerId: b! })).toThrow(/has an owner/)
  teams.deleteMember(a!)
  const [orphan, kept] = tools.snapshot().tools
  expect(orphan).toMatchObject({ ownerId: null, sharedWith: [b] })
  expect(kept!.sharedWith).toEqual([])
  // The assigned bot keeps using it.
  expect(tools.runnable(b!, 'pr-summary').n).toBe(1)
  expect(tools.list(b!)[0]).toMatchObject({ owner: '' })
  expect(() => tools.act({ kind: 'transfer', id: orphan!.id, ownerId: c! })).toThrow(/tool with the same name/)
  expect(() => tools.act({ kind: 'transfer', id: orphan!.id, ownerId: a! })).toThrow(/member who will take it over/)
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

test('the command route accepts only bot sessions on this computer and has no way to approve', async () => {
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
  // Commands from another device are not accepted yet.
  const far = cliApp(tools, { hostId: 'h1', local: false, everywhere: true })
  expect((await far('GET', '/tools?me=s-bot')).status).toBe(403)
})

test('screen route: reads files and approves; a phone has to open the admin lock to change anything', async () => {
  const { tools } = rig()
  tools.save('m1', folder())
  // A phone can change things only with the admin lock open.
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

test('whole server: a bot session opened by a channel uploads a tool, and gets the version to run after approval on the screen', async () => {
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
  const added = await ui('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude' })
  const memberId = (added.body.members as { id: string }[])[0]!.id
  // A direct message with a worktree attached opens the bot's session.
  const posted = await ui('POST', '/api/v1/channels', {
    kind: 'post',
    id: randomUUID(),
    roomId: `dm:${memberId}`,
    text: 'Make a tool',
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
  // The command token cannot reach the approval route.
  const snap = (await ui('GET', '/api/v1/bot-tools')).body as BotToolsSnapshot
  const action = { kind: 'approve', id: snap.tools[0]!.id, n: 1, hash: snap.tools[0]!.versions[0]!.hash }
  expect((await ask(conn.token, 'POST', '/api/v1/bot-tools', action)).status).toBe(401)
  expect(snap.tools[0]).toMatchObject({ ownerId: memberId, name: 'pr-summary', pending: 1 })
  expect((await ui('POST', '/api/v1/bot-tools', action)).status).toBe(200)
  expect((await cli('GET', `/tools/pr-summary/run?me=${me}`)).body).toMatchObject({ n: 1, files: folder() })
  expect((await cli('GET', `/tools?me=${me}`)).body.tools).toMatchObject([{ name: 'pr-summary', runnable: true }])
})
