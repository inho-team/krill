import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  OrcaRpcError,
  SendOutcomeUnknown,
  UnexpectedOrcaResponse,
  type TerminalKeys,
  type TerminalOccupant,
} from '@pitter/orca-client'
import type { RemoteStatus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { CliTerminals } from '../src/cli/cli-terminals.js'
import { startPitterServer } from '../src/index.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { cleanup, down, failure, fakeDeps, rig, term, wt, type Fake } from './cli-fixture.js'
import { TOKEN } from './helpers.js'

const ID = '7d0e1c2a-0000-4000-8000-000000000001'
const index = (conn: unknown) => Number((conn as { endpoint: string }).endpoint.split('/').at(-1))
const enter = (text: string) => ({ text, enter: true, interrupt: false })
const q = { requestId: ID, retry: false, worktreeId: 'r1::/p/krill' }
const lost = (method: string) => new SendOutcomeUnknown(method, new Error('ws://secret'))

/** A fake orca where a created terminal appears in the list of its device. */
async function setup(list: Fake[], over: Partial<OrcaDeps> = {}, occupant: TerminalOccupant = 'none') {
  const inputs: { host: number; handle: string; keys: TerminalKeys }[] = []
  const closed: string[] = []
  const reads: string[] = []
  const creates: Parameters<OrcaDeps['createTerminalOnce']>[1][] = []
  const t = await rig(list, 2000, {
    createTerminalOnce: async (c, a) => {
      creates.push(a)
      const handle = `term_${a.requestId.slice(-1)}`
      const on = list[index(c)]!
      if (!on.terminals?.some((x) => x.handle === handle))
        (on.terminals ??= []).push(term(handle, { worktreeId: a.worktreeId }))
      return { handle }
    },
    terminalOccupant: async () => occupant,
    sendToTerminal: async (c, handle, keys) => void inputs.push({ host: index(c), handle, keys }),
    closeTerminalChecked: async (_c, handle) => (closed.push(handle), true),
    readTerminal: async (_c, a) => (reads.push(a.handle), { lines: ['a'], limited: true, screenUnavailable: false }),
    ...over,
  })
  const open = () => new CliTerminals(t.hosts, t.lookup, t.deps, t.store, (l) => t.logs.push(l), 50, 50)
  const terminals = open()
  const me = t.lookup.local()
  return { ...t, me, inputs, closed, reads, creates, open, terminals }
}
const mac = (over: Partial<Fake> = {}): Fake => ({ name: 'mac', local: true, ...over })

test('types into and closes only terminals it created, and remembers them after an app restart', async () => {
  const t = await setup([mac({ terminals: [term('user')] })])
  const notMade = 'This terminal was not created with pitter terminal create.'
  expect(await failure(t.terminals.send('user', enter('ls'), t.me))).toEqual({
    status: 400,
    message: `${notMade} Nothing was typed.`,
  })
  expect(await failure(t.terminals.close('user', undefined, t.me))).toEqual({
    status: 400,
    message: `${notMade} It was not closed.`,
  })
  expect([t.inputs, t.closed]).toEqual([[], []])

  const made = await t.terminals.create(q, t.me)
  expect(made).toEqual({ hostId: t.ids[0], host: 'mac', id: 'term_1', requestId: ID })
  const again = t.open()
  await again.send('term_1', enter('ls'), t.me)
  await again.send('term_1', { enter: false, interrupt: true }, t.me)
  expect(t.inputs).toEqual([
    { host: 0, handle: 'term_1', keys: { text: 'ls', enter: true } },
    { host: 0, handle: 'term_1', keys: { interrupt: true } },
  ])
  expect(await again.close('term_1', undefined, t.me)).toEqual({
    hostId: t.ids[0],
    host: 'mac',
    id: 'term_1',
    stopped: true,
  })
  expect(t.closed).toEqual(['term_1'])
})

test.each([
  ['agent', 'An agent is running in this terminal.'],
  ['unknown', 'It cannot be confirmed whether an agent is running there.'],
] as const)('even for a terminal it created, does not type or close when the occupant is %s', async (occupant, why) => {
  const t = await setup([mac()], {}, occupant)
  const { id } = await t.terminals.create(q, t.me)
  expect(await failure(t.terminals.send(id, enter('ls'), t.me))).toEqual({
    status: 400,
    message: `${why} Nothing was typed.`,
  })
  expect(await failure(t.terminals.close(id, undefined, t.me))).toEqual({
    status: 400,
    message: `${why} It was not closed.`,
  })
  expect([t.inputs, t.closed]).toEqual([[], []])
})

test('does not type or close when the check for an agent fails', async () => {
  const t = await setup([mac()], {
    terminalOccupant: async () => {
      throw new OrcaRpcError('terminal.agentStatus', 'terminal_gone', 'terminal_gone')
    },
  })
  const { id } = await t.terminals.create(q, t.me)
  expect((await failure(t.terminals.send(id, enter('ls'), t.me))).status).toBe(502)
  expect((await failure(t.terminals.close(id, undefined, t.me))).status).toBe(502)
  expect([t.inputs, t.closed]).toEqual([[], []])
})

test('gives up when the check for an agent is slow, and does not type or close late', async () => {
  const answer: ((o: TerminalOccupant) => void)[] = []
  const t = await setup([mac()], { terminalOccupant: () => new Promise((r) => answer.push(r)) })
  const { id } = await t.terminals.create(q, t.me)
  expect(await failure(t.terminals.send(id, enter('ls'), t.me))).toEqual({
    status: 502,
    message: 'mac: could not check in time whether an agent is running there. Nothing was typed.',
  })
  expect((await failure(t.terminals.close(id, undefined, t.me))).status).toBe(502)
  for (const a of answer) a('none')
  await new Promise((r) => setTimeout(r, 20))
  expect([t.inputs, t.closed]).toEqual([[], []])
})

test('the same ID on another device is not a terminal it created', async () => {
  const t = await setup([mac(), { name: 'mini', terminals: [term('term_1')] }])
  await t.terminals.create({ ...q, host: 'mac' }, t.me)
  expect((await failure(t.terminals.send('term_1', { ...enter('ls'), host: 'mini' }, t.me))).status).toBe(400)
  const both = await failure(t.terminals.send('term_1', enter('ls'), t.me))
  expect(both.status).toBe(400)
  expect(both.message).toContain(`Choose one with --host: ${t.ids.join(', ')}`)
  expect(t.inputs).toEqual([])
})

test('list: only live ones, marking the ones it created and the agents', async () => {
  const t = await setup(
    [
      mac({
        terminals: [
          term('user', { title: 'Claude' }),
          term('old', { live: false }),
          term('slow', { worktreeId: 'r9::/x', title: '' }),
        ],
        worktrees: [wt('/p/krill', { displayName: 'Main' })],
      }),
      { name: 'mini', state: down },
    ],
    {
      terminalOccupant: async (_c, h) =>
        h === 'slow' ? await new Promise<never>(() => undefined) : h === 'user' ? 'agent' : 'none',
    },
  )
  await t.terminals.create(q, t.me)
  const at = { hostId: t.ids[0], host: 'mac' }
  const here = { ...at, worktreeId: 'r1::/p/krill', repo: 'krill', workspace: 'Main' }
  const r = await t.terminals.list({})
  expect(r.terminals).toEqual([
    { ...here, id: 'user', title: 'Claude', made: false, agent: true },
    { ...at, id: 'slow', worktreeId: 'r9::/x', repo: null, workspace: null, title: null, made: false, agent: null },
    { ...here, id: 'term_1', title: 'zsh', made: true, agent: false },
  ])
  expect(r.hosts.map((h) => [h.name, h.error])).toEqual([
    ['mac', undefined],
    ['mini', 'Disconnected.'],
  ])
  expect((await t.terminals.list({ worktree: 'r9::/x' })).terminals.map((x) => x.id)).toEqual(['slow'])
})

test('create: finds the worktree and tells orca whether it is a repeated call', async () => {
  const t = await setup([mac()])
  expect((await failure(t.terminals.create({ ...q, worktreeId: 'nope' }, t.me))).status).toBe(404)
  await t.terminals.create({ ...q, title: 'Server', command: 'pnpm dev' }, t.me)
  await t.terminals.create({ ...q, requestId: ID.replace(/1$/, '2'), retry: true }, t.me)
  expect(t.creates).toEqual([
    { worktreeId: 'r1::/p/krill', requestId: ID, title: 'Server', command: 'pnpm dev', adopt: false },
    { worktreeId: 'r1::/p/krill', requestId: ID.replace(/1$/, '2'), adopt: true },
  ])
  const two = await setup([mac(), { name: 'mini' }])
  expect((await failure(two.terminals.create(q, two.me))).status).toBe(400)
})

test('create again: answers from the record if there is one, and refuses different content', async () => {
  const t = await setup([mac()])
  const first = await t.terminals.create({ ...q, command: 'a' }, t.me)
  expect(await t.open().create({ ...q, command: 'a', retry: true }, t.me)).toEqual(first)
  expect(t.creates).toHaveLength(1)
  expect(await failure(t.terminals.create({ ...q, command: 'b', retry: true }, t.me))).toEqual({
    status: 400,
    message:
      'Same request ID, but the worktree, title or command differs from the first time. No new terminal was created.',
  })
})

test('after the first response is lost, can type into the terminal obtained by calling again', async () => {
  const t = await setup([mac()])
  const create = t.deps.createTerminalOnce
  t.deps.createTerminalOnce = async (c, a) => {
    await create(c, a)
    throw lost('terminal.create')
  }
  expect(await failure(t.terminals.create(q, t.me))).toEqual({
    status: 504,
    message: 'mac: it is unknown whether this was processed.',
  })
  t.deps.createTerminalOnce = create
  const { id } = await t.terminals.create({ ...q, retry: true }, t.me)
  await t.terminals.send(id, enter('ls'), t.me)
  expect(t.inputs).toHaveLength(1)
})

test('does not read a finished or missing terminal, because reading could make orca start it again', async () => {
  const t = await setup([
    mac({ terminals: [term('old', { live: false }), term('now')] }),
    { name: 'mini', state: down },
  ])
  const read = { limit: 50, screen: false }
  for (const id of ['old', 'nope'])
    expect(await failure(t.terminals.read(id, read, t.me))).toEqual({
      status: 404,
      message: `No live terminal: ${id}. Devices not fully read: mini`,
    })
  expect(t.reads).toEqual([])
  expect(await t.terminals.read('now', read, t.me)).toEqual({
    hostId: t.ids[0],
    host: 'mac',
    id: 'now',
    lines: ['a'],
    limited: true,
    screenUnavailable: false,
  })
})

test('504 when the result is unknown, 502 when the terminal refuses', async () => {
  const t = await setup([mac()])
  const { id } = await t.terminals.create(q, t.me)
  for (const e of [lost('x'), new UnexpectedOrcaResponse('x', {}, [])]) {
    t.deps.sendToTerminal = async () => Promise.reject(e)
    t.deps.closeTerminalChecked = async () => Promise.reject(e)
    expect((await failure(t.terminals.send(id, enter('ls'), t.me))).status).toBe(504)
    expect((await failure(t.terminals.close(id, undefined, t.me))).status).toBe(504)
  }
  t.deps.sendToTerminal = async () => Promise.reject(new OrcaRpcError('terminal.send', 'input_rejected', 'reason'))
  expect(await failure(t.terminals.send(id, enter('ls'), t.me))).toEqual({
    status: 502,
    message:
      'mac: the terminal did not accept all of the input. Part of it may have gone in, so read the terminal to check.',
  })
})

test('leaves neither the command nor the typed text in the logs or the DB', async () => {
  const t = await setup([mac()])
  const { id } = await t.terminals.create({ ...q, command: 'SECRET-COMMAND', title: 'SECRET-TITLE' }, t.me)
  await t.terminals.send(id, enter('SECRET-INPUT'), t.me)
  t.deps.sendToTerminal = async () => Promise.reject(lost('terminal.send'))
  await failure(t.terminals.send(id, enter('SECRET-INPUT'), t.me))
  const files = readdirSync(t.dir).map((f) => readFileSync(join(t.dir, f), 'latin1'))
  expect(files.join('')).toContain(ID)
  expect(files.join('') + t.logs.join('\n')).not.toContain('SECRET')
})

test('keeps only up to 1000 records', async () => {
  const t = await setup([mac()])
  for (let i = 0; i < 1000; i++) t.store.cliTerminals.save(`old-${i}`, { requestId: `old-${i}` }, i)
  await t.terminals.create(q, t.me)
  const left = t.store.cliTerminals.list() as { requestId: string }[]
  expect(left).toHaveLength(1000)
  expect([left[0]!.requestId, left.at(-1)!.requestId]).toEqual(['old-1', ID])
})

test('routes: response shapes, input checks, tokens and the external port', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-terminals-'))
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    orca: {
      ...fakeDeps([{ name: 'mac', terminals: [term('t/1')] }]),
      createTerminalOnce: async () => ({ handle: 't/1' }),
      terminalOccupant: async () => 'none',
    },
    log: () => undefined,
  })
  cleanup.push(() => server.close())
  const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }
  const ask = async (method: string, path: string, body?: unknown, auth: string | null = token, base = server.url) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json().catch(() => undefined)) as Record<string, unknown> }
  }
  await ask('POST', '/api/v1/hosts', { name: 'mac', pairingCode: '0' }, TOKEN)

  const at = '/cli/v1/terminals'
  const one = `${at}/${encodeURIComponent('t/1')}`
  const routes: [string, string, unknown, string][] = [
    ['POST', at, q, 'made'],
    ['GET', at, undefined, 'terminals'],
    ['GET', `${one}/output?limit=5&screen=1`, undefined, 'output'],
    ['POST', `${one}/input`, enter('ls'), 'ok'],
    ['POST', `${one}/close`, {}, 'closed'],
  ]
  const { port } = (await ask('PATCH', '/api/v1/remote', { enabled: true }, TOKEN)).body as unknown as RemoteStatus
  for (const [method, path, body, field] of routes) {
    const r = await ask(method, path, body)
    expect(r, path).toMatchObject({ status: 200 })
    expect(r.body).toHaveProperty(field)
    expect((await ask(method, path, body, null)).status).toBe(401)
    const out = await ask(method, path, body, token, `http://127.0.0.1:${port}`)
    expect(out.body ?? {}).not.toHaveProperty(field)
  }
  const bad: [string, string, unknown][] = [
    ['GET', `${one}/output?limit=0`, undefined],
    ['GET', `${one}/output?limit=2001`, undefined],
    ['POST', `${one}/input`, enter('a\nb')],
    ['POST', `${one}/input`, { enter: false, interrupt: false }],
    ['POST', `${one}/input`, { text: 'a', enter: false, interrupt: true }],
    ['POST', at, { ...q, requestId: 'x' }],
    ['POST', at, { ...q, command: 'a\u001bb' }],
  ]
  for (const [method, path, body] of bad) expect((await ask(method, path, body)).status, path).toBe(400)
})
