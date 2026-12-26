// O1(멈춤과 정리) 실제 확인. 임시 dataDir의 서버와 pitter 명령으로 시험용 저장소에서만 한다.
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
// 맥북은 새 페어링을 만들어 붙고 끝나면 해제한다. 다른 기기는 적합성 시험의 페어링을 그대로 쓴다.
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
// Pitter는 숨긴 저장소를 보이지 않는다. 확인하는 동안만 보이게 한다.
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

const mask = (s: string) => s.replaceAll(wt.id, '<시험 워크트리>').replace(/\/Users\/[^/\s"]+/g, '~')
/** `pitter task … --json`이 내는 작업에서 이 확인이 보는 칸. */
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
/** 명령마다 이 가운데 하나만 온다(show·start·list). */
interface CliJson {
  task: TaskJson
  started: { task: TaskJson }
  tasks: TaskJson[]
}
async function cli(
  args: string[],
  stdin = '',
): Promise<{ code: number; out: string; err: string; json: () => CliJson }> {
  // 서버가 같은 프로세스에서 돌므로 기다리는 동안 막지 않는다.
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
  console.log(`\n$ pitter ${mask(args.join(' ')).replace(/--body-file \S+/, '--body-file <파일>')}  → ${r.status}`)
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
  console.log(`${ok ? '통과' : '실패'}: ${what}`)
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

  // 1. 맡기고, 일하는 도중에 멈춘다.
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
  check('일하는 중인 일을 멈춘다(종료 코드 0, 멈춤)', stop.code === 0 && stop.out.startsWith('Stopped:'))
  await sleep(12_000)
  const afterStop = await stateOf(a.id)
  check('멈춘 뒤에도 멈춤이고 실패 소식이 없다', afterStop.state === 'halted' && afterStop.news === null)

  // 2. 멈춘 채팅에 이어 보낸다.
  await cli([
    'task',
    'send',
    a.id,
    '--body-file',
    body('Do not use any tools. Reply with the word RESUMED and then this exact last line:\npitter: 끝냄'),
  ])
  const waited = await cli(['task', 'wait', a.id, '--timeout', '180'])
  check('멈춘 일에 이어 보내면 같은 채팅이 끝낸다', waited.code === 0 && waited.out.includes('RESUMED'))

  // 3. 닫는다. 닫은 뒤에는 보내지 못하고 다시 맡기기를 안내한다.
  const close = await cli(['task', 'close', a.id])
  check('끝난 일의 채팅을 닫는다', close.code === 0 && (await stateOf(a.id)).chatClosed === true)
  await sleep(3000)
  const refused = await cli(['task', 'send', a.id, '--body-file', body('hi')])
  check(
    '닫은 채팅에는 보내지 않고 retry를 안내한다',
    refused.code === 1 && refused.err.includes(`pitter task retry ${a.id}`),
  )

  // 4. 다른 에이전트에게 다시 맡긴다.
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
    '다시 맡기면 새 작업이 생기고 앞 작업은 다시 맡김이 된다',
    b.retryOf === a.id && old.state === 'retried' && old.retriedBy === b.id && b.worktreeId === wt.id,
  )
  const waitedB = await cli(['task', 'wait', b.id, '--timeout', '240'])
  check('다시 맡은 Codex가 끝낸다', waitedB.code === 0 && waitedB.out.includes('HELLO'))

  // 5. 강도: 모르는 값은 거절하고, 아는 값은 받는다. 시작하자마자 멈춘다.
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
    '모르는 강도는 거절하고 일을 남기지 않는다',
    bad.code === 1 &&
      bad.err.includes('받지 않는다') &&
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
  check('아는 강도로 시작한다', c.state === 'working' && c.effort === 'low')
  const early = await cli(['task', 'stop', c.id])
  check('시작하자마자 멈춰도 멈춤으로 확인한다', early.code === 0 && (await stateOf(c.id)).state === 'halted')
  await sleep(15_000)
  const quiet = await stateOf(c.id)
  check('바로 멈춘 일이 세션 닫힘으로 바뀌지 않는다', quiet.state === 'halted' && quiet.news === null)
  const back = await cli([
    'task',
    'send',
    c.id,
    '--body-file',
    body('Do not use any tools. Reply with the word BACK and then this exact last line:\npitter: 끝냄'),
  ])
  const waitedC = await cli(['task', 'wait', c.id, '--timeout', '180'])
  // 끝냄인지 못 끝냄인지는 에이전트의 판단이다. 글을 받아 답했는지만 본다.
  const ended = (await stateOf(c.id)).state
  check(
    '목록에서 빠진 멈춘 채팅도 글을 받아 답한다',
    back.code === 0 && waitedC.out.includes('BACK') && ['done', 'not_done'].includes(ended),
  )

  // 6. 서버를 껐다 켜도 상태가 남는다.
  const before = JSON.stringify(
    (await cli(['task', 'list', '--all', '--json'])).json().tasks.map((t) => [t.id, t.state, t.chatClosed]),
  )
  await server.close()
  server = await startPitterServer(serverOpts)
  await sleep(4000)
  const after = JSON.stringify(
    (await cli(['task', 'list', '--all', '--json'])).json().tasks.map((t) => [t.id, t.state, t.chatClosed]),
  )
  check('껐다 켠 뒤에도 상태가 같다', after === before && after.includes('retried') && after.includes('true'))
  await cli(['task', 'list', '--all'])
} finally {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  await destroyScratchWorktrees(conn).catch((e) => console.log(`정리 실패: ${(e as Error).message}`))
  await raw(conn, 'repo.setHidden', { repo: `id:${repo.id}`, hidden: true }).catch(() =>
    console.log('저장소를 다시 숨기지 못했다'),
  )
  await server.close().catch(() => undefined)
  if (deviceId) {
    try {
      execFileSync('orca', ['pair', 'revoke', deviceId], { encoding: 'utf8' })
      console.log('시험 페어링 해제함')
    } catch {
      console.log('시험 페어링을 해제하지 못했다. orca pair devices 로 확인한다.')
    }
  }
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
}
console.log(`\n결과: ${results.filter(([, ok]) => ok).length}/${results.length} 통과`)
process.exit(results.every(([, ok]) => ok) && results.length === 13 ? 0 : 1)
