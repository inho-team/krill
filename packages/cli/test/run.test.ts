import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { netError, rig, ticket, TOKEN } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/tickets'
const OFF = 'The Pitter app is not running. Open the app and try again.\n'
const SANDBOX = 'The sandbox blocked the connection to Pitter. Run the same command again with escalated permissions.\n'

test.each([
  [['ticket', 'list'], 'GET', BASE, undefined],
  [['ticket', 'list', '--status', 'todo'], 'GET', `${BASE}?status=todo`, undefined],
  [['ticket', 'show', 'pit-12'], 'GET', `${BASE}/PIT-12`, undefined],
  [['ticket', 'create', '--title', 'New work'], 'POST', BASE, { title: 'New work' }],
  [
    ['ticket', 'update', 'PIT-12', '--status', 'review', '--link', 'PR #52'],
    'PATCH',
    `${BASE}/PIT-12`,
    { status: 'review', link: 'PR #52' },
  ],
  [['ticket', 'update', 'PIT-12', '--link', ''], 'PATCH', `${BASE}/PIT-12`, { link: '' }],
])('sends %j to the server', async (argv, method, url, body) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls).toEqual([{ method, url, auth: `Bearer ${TOKEN}`, body }])
  expect(r.err()).toBe('')
})

test('--json prints only the same JSON as the server response', async () => {
  const list = rig()
  await run(['ticket', 'list', '--json'], list.io)
  expect(JSON.parse(list.out())).toEqual({ tickets: [ticket] })
  const show = rig()
  await run(['ticket', 'show', 'PIT-12', '--json'], show.io)
  expect(JSON.parse(show.out())).toEqual({ ticket })
})

test('output for people', async () => {
  const list = rig({ reply: { tickets: [ticket, { ...ticket, key: 'PIT-3', assignee: null, title: 'two\nlines' }] } })
  await run(['ticket', 'list'], list.io)
  expect(list.out()).toBe('PIT-12  review  Fix sign-in  Seoha\nPIT-3  review  two lines  unassigned\n')
  const empty = rig({ reply: { tickets: [] } })
  await run(['ticket', 'list'], empty.io)
  expect(empty.out()).toBe('No tickets.\n')
  const show = rig()
  await run(['ticket', 'show', 'PIT-12'], show.io)
  expect(show.out()).toBe(
    'PIT-12  Fix sign-in\nStatus: review\nAssignee: Seoha\nTag: GUI\nLink: PR #52\n\nFirst line of the body\nSecond line\n',
  )
})

test('reads the body from a file or stdin', async () => {
  const file = rig()
  const path = join(file.dir, 'body.md')
  writeFileSync(path, 'file body')
  await run(['ticket', 'create', '--title', 'a', '--body-file', path], file.io)
  expect(file.calls[0]!.body).toEqual({ title: 'a', body: 'file body' })
  const stdin = rig({ stdin: 'standard input' })
  await run(['ticket', 'create', '--title', 'a', '--body-file', '-'], stdin.io)
  expect(stdin.calls[0]!.body).toEqual({ title: 'a', body: 'standard input' })
})

test('does not create a ticket when the body file is missing', async () => {
  const r = rig()
  expect(await run(['ticket', 'create', '--title', 'a', '--body-file', join(r.dir, 'none.md')], r.io)).toBe(1)
  expect(r.err()).toContain('Cannot read the body file')
  expect(r.calls).toEqual([])
})

test('does not create a ticket when a body was announced but is empty', async () => {
  const r = rig({ stdin: ' \n' })
  expect(await run(['ticket', 'create', '--title', 'a', '--body-file', '-'], r.io)).toBe(1)
  expect(r.err()).toBe('The body is empty, so no ticket was created.\n')
  expect(r.calls).toEqual([])
})

test.each([
  [[]],
  [['nope']],
  [['ticket']],
  [['ticket', 'delete', 'PIT-1']],
  [['ticket', 'list', '--status', 'doing']],
  [['ticket', 'list', 'extra']],
  [['ticket', 'show']],
  [['ticket', 'show', 'PIT-0']],
  [['ticket', 'show', 'PIT-1', 'PIT-2']],
  [['ticket', 'create']],
  [['ticket', 'create', '--title', ' ']],
  [['ticket', 'update', 'PIT-1']],
  [['ticket', 'update', 'PIT-1', '--title', 'x']],
])('%j is a usage error', async (argv) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(2)
  expect(r.err()).not.toBe('')
  expect(r.out()).toBe('')
  expect(r.calls).toEqual([])
})

test.each([[['--help']], [['-h']], [['ticket', '--help']], [['ticket', 'show', '-h']], [['skills', 'get', '--help']]])(
  '%j prints the usage and exits with 0',
  async (argv) => {
    const r = rig()
    expect(await run(argv, r.io)).toBe(0)
    expect(r.out()).toContain('pitter ticket update')
    expect(r.calls).toEqual([])
  },
)

test('--help in place of an option value is not help', async () => {
  const missing = rig()
  expect(await run(['ticket', 'create', '--title', '--help'], missing.io)).toBe(2)
  expect(missing.out()).toBe('')
  const literal = rig()
  expect(await run(['ticket', 'create', '--title=--help'], literal.io)).toBe(0)
  expect(literal.calls[0]!.body).toEqual({ title: '--help' })
})

test('line breaks in a one-line value cannot imitate another line', async () => {
  const r = rig({ reply: { ticket: { ...ticket, title: 'A\nStatus: done', tag: 'x\ny', link: 'PR\nAssignee: me' } } })
  await run(['ticket', 'show', 'PIT-12'], r.io)
  expect(r.out().split('\n').slice(0, 5)).toEqual([
    'PIT-12  A Status: done',
    'Status: review',
    'Assignee: Seoha',
    'Tag: x y',
    'Link: PR Assignee: me',
  ])
})

test('says to open the app when it is not running (no file, stale file)', async () => {
  for (const r of [rig({ noFile: true }), rig({ fail: netError('ECONNREFUSED') })]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(OFF)
  }
})

test('reads the connection info from the Pitter folder first, then from the krill folder', async () => {
  const r = rig()
  const home = mkdtempSync(join(tmpdir(), 'pitter-home-'))
  const put = (name: string, token: string) => {
    const dir = join(home, 'Library/Application Support', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'cli.json'), JSON.stringify({ v: 1, url: 'http://127.0.0.1:47800', token }))
  }
  const io = { ...r.io, env: {}, home }
  const [old, now] = ['o'.repeat(TOKEN.length), 'n'.repeat(TOKEN.length)]
  put('krill', old)
  expect(await run(['ticket', 'list'], io)).toBe(0)
  put('Pitter', now)
  expect(await run(['ticket', 'list'], io)).toBe(0)
  expect(r.calls.map((c) => c.auth)).toEqual([`Bearer ${old}`, `Bearer ${now}`])
})

test('says to escalate permissions when the sandbox blocks the connection', async () => {
  const unreadable = rig()
  chmodSync(join(unreadable.dir, 'cli.json'), 0o000)
  for (const r of [unreadable, rig({ fail: netError('EPERM') }), rig({ fail: netError('EACCES') })]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(SANDBOX)
  }
})

test('passes on the server error text as is', async () => {
  const r = rig({ status: 404, reply: { code: 'not_found', message: 'No such ticket: PIT-99' } })
  expect(await run(['ticket', 'show', 'PIT-99'], r.io)).toBe(1)
  expect(r.err()).toBe('No such ticket: PIT-99\n')
})

test('does not silently accept a response of a different shape', async () => {
  const r = rig({ reply: { tickets: [{ key: 1 }] } })
  expect(await run(['ticket', 'list'], r.io)).toBe(1)
  expect(r.err()).toContain('unknown response')
  expect(r.out()).toBe('')
})

test('says to open the app when another program uses the port of an app that quit', async () => {
  const cases = [
    rig({ reply: '<html>' }),
    rig({ status: 404, reply: '404 page not found' }),
    rig({ status: 404, reply: { error: 'nope' } }),
    rig({ status: 302, reply: '' }),
    rig({ fail: netError('HPE_INVALID_CONSTANT') }),
  ]
  for (const r of cases) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(
      'The Pitter app does not seem to be running (another program answered). Open the app and try again.\n',
    )
  }
})

test('does not follow a response that redirects elsewhere', async () => {
  const r = rig()
  let redirect: string | undefined
  const inner = r.io.fetch
  r.io.fetch = (input, init) => {
    redirect = init?.redirect
    return inner(input, init)
  }
  await run(['ticket', 'list'], r.io)
  expect(redirect).toBe('manual')
})

test('does not print the token in errors either', async () => {
  const cases = [
    rig({ fail: new Error(`bad ${TOKEN}`) }),
    rig({ status: 500, reply: { code: 'internal', message: `x ${TOKEN}` } }),
    rig({ reply: `<${TOKEN}>` }),
  ]
  const broken = rig()
  writeFileSync(join(broken.dir, 'cli.json'), `{"token":"${TOKEN}"`)
  for (const r of [...cases, broken]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.out() + r.err()).not.toContain(TOKEN)
  }
})
