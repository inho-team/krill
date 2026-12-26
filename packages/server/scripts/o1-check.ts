// Real check of O1 (stop and clean up). Uses only the test repository, with a server on a temporary dataDir and the pitter command.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAgentSession } from '../../orca-client/src/index.js'
import { loadDevHost, prepareDevHome } from '../../orca-client/conformance/dev-hosts.js'
import { raw } from '../../orca-client/conformance/raw.js'
import {
  destroyScratchWorktrees,
  ensureScratchRepo,
  prepareScratchWorktree,
} from '../../orca-client/conformance/scratch.js'
import { startPitterServer } from '../src/index.js'
import { realOrcaDeps } from '../src/orca/orca-deps.js'

const dataDir = mkdtempSync(join(tmpdir(), 'pitter-o1-'))
const work = mkdtempSync(join(tmpdir(), 'pitter-o1-body-'))
const token = randomBytes(16).toString('hex')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
prepareDevHome()
// The local Mac creates a new pairing to attach and revokes it at the end. Other devices reuse the conformance test pairing as is.
const hostName = process.env.O1_HOST ?? 'macbook'
const conn = loadDevHost(hostName)
const orca =
  hostName === 'macbook'
    ? undefined
    : {
        ...realOrcaDeps(),
        pairFromCode: (async () => ({ connection: conn })) as unknown as ReturnType<
          typeof realOrcaDeps
        >['pairFromCode'],
      }
const serverOpts = { dataDir, sessionToken: token, port: 0, ...(orca ? { orca } : {}) }
const repo = await ensureScratchRepo(conn)
// Pitter does not show hidden repositories. Make it visible only while checking.
await raw(conn, 'repo.setHidden', { repo: `id:${repo.id}`, hidden: false })
const wt = await prepareScratchWorktree(conn)
const sessions: string[] = []
let deviceId: string | undefined
let server = await startPitterServer(serverOpts)
const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
const api = async (method: string, path: string, body?: unknown) =>
  (await fetch(`${server.url}/api/v1${path}`, {
    method,
    headers: auth,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).then((r) => r.json())) as Record<string, unknown>

const mask = (s: string) => s.replaceAll(wt.id, '<test worktree>').replace(/\/Users\/[^/\s"]+/g, '~')
/** The fields this check looks at in the task that `pitter task … --json` prints. */
interface TaskJson {
  id: string
  sessionId: string
  worktreeId: string
  state: string
  news?: unknown
  retryOf?: string
  retriedBy?: string
  effort?: string
  chatClosed?: boolean
}
/** Each command returns only one of these (show, start, list). */
interface CliJson {
  task: TaskJson
  started: { task: TaskJson }
  tasks: TaskJson[]
}
async function cli(
  args: string[],
  stdin = '',
): Promise<{ code: number; out: string; err: string; json: () => CliJson }> {
  // The server runs in the same process, so do not block while waiting.
  const r = await new Promise<{ status: number; stdout: string; stderr: string }>((resolve) => {
    const child = spawn('pnpm', ['exec', 'tsx', '../cli/src/main.ts', ...args], {
      env: { ...process.env, PITTER_USER_DATA: dataDir, ORCA_AGENT_SESSION_ID: '' },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (status) => resolve({ status: status ?? -1, stdout, stderr }))
    child.stdin.end(stdin)
  })
  console.log(`\n$ pitter ${mask(args.join(' ')).replace(/--body-file \S+/, '--body-file <file>')}  → ${r.status}`)
  const shown = args.includes('--json') ? '' : mask(r.stdout)
  if (shown) console.log(shown.trimEnd())
  if (r.stderr.trim()) console.log(`[stderr] ${mask(r.stderr).trim().split('\n').slice(0, 3).join('\n')}`)
  return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) }
}
const body = (text: string) => {
  const p = join(work, `${randomBytes(3).toString('hex')}.md`)
  writeFileSync(p, text)
  return p
}
const results: [string, boolean][] = []
const check = (what: string, ok: boolean) => {
  results.push([what, ok])
  console.log(`${ok ? 'pass' : 'fail'}: ${what}`)
}
const COUNT = 'Do not use any tools. Count slowly from 1 to 3000, one number per line.'
const stateOf = async (id: string) => (await cli(['task', 'show', id, '--json'])).json().task

try {
  let code = 'dev-host'
  if (hostName === 'macbook') {
    const paired = JSON.parse(execFileSync('orca', ['pair', '--address', '127.0.0.1', '--json'], { encoding: 'utf8' }))
    deviceId = paired.result.deviceId
    code = paired.result.pairingUrl
  }
  const host = await api('POST', '/hosts', { name: 'mac', pairingCode: code })
  for (let i = 0; i < 40; i++) {
    const list = (await api('GET', '/hosts')) as unknown as { id: string; state: string }[]
    if (Array.isArray(list) && list.find((h) => h.id === host.id)?.state === 'connected') break
    await sleep(500)
  }

  // 1. Hand out work and stop it midway.
  const a = (
    await cli([
      'task',
      'start',
      '--agent',
      'claude',
      '--title',
      'O1 count',
      '--worktree',
      wt.id,
      '--body-file',
      body(COUNT),
      '--json',
    ])
  ).json().started.task
  sessions.push(a.sessionId)
  await sleep(8000)
  const stop = await cli(['task', 'stop', a.id])
  check('stops work in progress (exit code 0, halted)', stop.code === 0 && stop.out.startsWith('Stopped:'))
  await sleep(12_000)
  const afterStop = await stateOf(a.id)
  check('stays halted after the stop, with no failure news', afterStop.state === 'halted' && afterStop.news === null)

  // 2. Send a follow-up to the halted chat.
  await cli([
    'task',
    'send',
    a.id,
    '--body-file',
    body('Do not use any tools. Reply with the word RESUMED and then this exact last line:\npitter: 끝냄'),
  ])
  const waited = await cli(['task', 'wait', a.id, '--timeout', '180'])
  check('a follow-up to halted work is finished by the same chat', waited.code === 0 && waited.out.includes('RESUMED'))

  // 3. Close it. Once closed it refuses messages and points to handing the work out again.
  const close = await cli(['task', 'close', a.id])
  check('closes the chat of finished work', close.code === 0 && (await stateOf(a.id)).chatClosed === true)
  await sleep(3000)
  const refused = await cli(['task', 'send', a.id, '--body-file', body('hi')])
  check(
    'sends nothing to a closed chat and points to retry',
    refused.code === 1 && refused.err.includes(`pitter task retry ${a.id}`),
  )

  // 4. Hand the work to a different agent.
  const again = await cli([
    'task',
    'retry',
    a.id,
    '--agent',
    'codex',
    '--body-file',
    body('Do not change any files. Reply with the word HELLO and then this exact last line:\npitter: 끝냄'),
    '--json',
  ])
  const b = again.json().started.task
  sessions.push(b.sessionId)
  const old = await stateOf(a.id)
  check(
    'handing it out again creates a new task and marks the earlier one as retried',
    b.retryOf === a.id && old.state === 'retried' && old.retriedBy === b.id && b.worktreeId === wt.id,
  )
  const waitedB = await cli(['task', 'wait', b.id, '--timeout', '240'])
  check('the Codex that took it over finishes it', waitedB.code === 0 && waitedB.out.includes('HELLO'))

  // 5. Effort: unknown values are refused, known ones accepted. Stop right after starting.
  const bad = await cli([
    'task',
    'start',
    '--agent',
    'claude',
    '--title',
    'O1 effort',
    '--worktree',
    wt.id,
    '--model',
    'claude-haiku-5-5',
    '--effort',
    'krill-no-such',
    '--body-file',
    body(COUNT),
  ])
  check(
    'refuses an unknown effort and leaves no task behind',
    bad.code === 1 &&
      bad.err.includes('does not accept') &&
      (await cli(['task', 'list', '--json'])).json().tasks.length === 0,
  )
  const c = (
    await cli([
      'task',
      'start',
      '--agent',
      'claude',
      '--title',
      'O1 effort',
      '--worktree',
      wt.id,
      '--model',
      'claude-haiku-5-5',
      '--effort',
      'low',
      '--body-file',
      body(COUNT),
      '--json',
    ])
  ).json().started.task
  sessions.push(c.sessionId)
  check('starts with a known effort', c.state === 'working' && c.effort === 'low')
  const early = await cli(['task', 'stop', c.id])
  check(
    'confirms the halt even when stopped right after starting',
    early.code === 0 && (await stateOf(c.id)).state === 'halted',
  )
  await sleep(15_000)
  const quiet = await stateOf(c.id)
  check('work stopped right away does not turn into a closed session', quiet.state === 'halted' && quiet.news === null)
  const back = await cli([
    'task',
    'send',
    c.id,
    '--body-file',
    body('Do not use any tools. Reply with the word BACK and then this exact last line:\npitter: 끝냄'),
  ])
  const waitedC = await cli(['task', 'wait', c.id, '--timeout', '180'])
  // Whether it is done or not is the agent's call. Only check that it received the text and answered.
  const ended = (await stateOf(c.id)).state
  check(
    'a halted chat that left the list still receives text and answers',
    back.code === 0 && waitedC.out.includes('BACK') && ['done', 'not_done'].includes(ended),
  )

  // 6. State survives a server restart.
  const before = JSON.stringify(
    (await cli(['task', 'list', '--all', '--json'])).json().tasks.map((t) => [t.id, t.state, t.chatClosed]),
  )
  await server.close()
  server = await startPitterServer(serverOpts)
  await sleep(4000)
  const after = JSON.stringify(
    (await cli(['task', 'list', '--all', '--json'])).json().tasks.map((t) => [t.id, t.state, t.chatClosed]),
  )
  check('state is the same after a restart', after === before && after.includes('retried') && after.includes('true'))
  await cli(['task', 'list', '--all'])
} finally {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  await destroyScratchWorktrees(conn).catch((e) => console.log(`cleanup failed: ${(e as Error).message}`))
  await raw(conn, 'repo.setHidden', { repo: `id:${repo.id}`, hidden: true }).catch(() =>
    console.log('could not hide the repository again'),
  )
  await server.close().catch(() => undefined)
  if (deviceId) {
    try {
      execFileSync('orca', ['pair', 'revoke', deviceId], { encoding: 'utf8' })
      console.log('test pairing revoked')
    } catch {
      console.log('could not revoke the test pairing. Check with orca pair devices.')
    }
  }
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
}
console.log(`\nResult: ${results.filter(([, ok]) => ok).length}/${results.length} passed`)
process.exit(results.every(([, ok]) => ok) && results.length === 13 ? 0 : 1)
