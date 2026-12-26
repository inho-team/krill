// pitter session stop·close 실제 확인. 임시 dataDir의 서버와 pitter 명령으로, 시험용 저장소에 새로 연 Claude 채팅 하나에만 한다.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  agentLoad,
  agentPlaces,
  closeAgentSession,
  createEmptyAgentSession,
  sendToAgent,
} from '../../orca-client/src/index.js'
import { loadDevHost, prepareDevHome } from '../../orca-client/conformance/dev-hosts.js'
// 같은 기기의 다른 시험이 만든 워크트리를 지우지 않게 이름을 나눈다.
process.env.PITTER_SCRATCH_PREFIX ??= 'krill-sess-'
const { destroyScratchWorktrees, prepareScratchWorktree } = await import('../../orca-client/conformance/scratch.js')
const { startPitterServer } = await import('../src/index.js')
const { realOrcaDeps } = await import('../src/orca/orca-deps.js')

const dataDir = mkdtempSync(join(tmpdir(), 'pitter-session-'))
const token = randomBytes(16).toString('hex')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
prepareDevHome()
const conn = loadDevHost(process.env.PITTER_CONFORMANCE_HOST ?? 'macbook')
const wt = await prepareScratchWorktree(conn)
const id = `krill-${randomUUID()}`
const orca = {
  ...realOrcaDeps(),
  localPairingCode: async () => 'dev-host',
  pairFromCode: (async () => ({ connection: conn })) as never,
}
/** 채팅이 백그라운드로 띄우는 명령. 이 숫자로 프로세스를 찾는다. */
const NAP = `sleep ${200 + (process.pid % 97)}.${process.pid}`
const napping = () => execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).split('\n').includes(NAP)
const server = await startPitterServer({ dataDir, sessionToken: token, port: 0, externalPort: 0, cliPort: 0, orca })
const mask = (s: string) =>
  s
    .replaceAll(wt.id, '<시험 워크트리>')
    .replaceAll(id, '<시험 채팅>')
    .replace(/\/Users\/[^/\s"]+/g, '~')

async function cli(args: string[], me = '') {
  // 서버가 같은 프로세스에서 돌므로 기다리는 동안 막지 않는다.
  const r = await new Promise<{ code: number; out: string; err: string }>((resolve) => {
    const child = spawn('pnpm', ['exec', 'tsx', '../cli/src/main.ts', ...args], {
      env: { ...process.env, PITTER_USER_DATA: dataDir, ORCA_AGENT_SESSION_ID: me },
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('close', (code) => resolve({ code: code ?? -1, out, err }))
    child.stdin.end()
  })
  console.log(`\n$ pitter ${mask(args.join(' '))}  → ${r.code}\n${mask(r.out + r.err).trim()}`)
  return r
}
const results: boolean[] = []
const check = (what: string, ok: boolean) => {
  results.push(ok)
  console.log(`${ok ? '통과' : '실패'}: ${what}`)
}

try {
  await fetch(`${server.url}/api/v1/hosts/local`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mac' }),
  })
  await createEmptyAgentSession(conn, { sessionId: id, worktreeId: wt.id, agent: 'claude' })
  await sendToAgent(conn, {
    id,
    requestId: randomUUID(),
    text: `Start the shell command \`${NAP}\` with your Bash tool in the background (run_in_background). Then, without any other tool, count slowly from 1 to 3000, one number per line.`,
  })
  // 백그라운드 작업이 보일 때까지 기다린다. 보이지 않아도 나머지는 확인한다.
  for (let i = 0; i < 25 && !(await agentLoad(conn, id)).background; i++) await sleep(1000)
  await sleep(2000)
  await sendToAgent(conn, { id, requestId: randomUUID(), text: 'Reply with only: QUEUED' })
  console.log(`정지 전: ${JSON.stringify(await agentLoad(conn, id))}`)

  check('백그라운드 작업이 돈다', napping())

  const self = await cli(['session', 'stop', id], id)
  check('자기 자신은 거절한다', self.code === 1 && self.err.includes('자기 자신'))
  const busy = await cli(['session', 'close', id])
  check('일하는 중이면 닫지 않는다', busy.code === 1 && busy.err.includes('아직 일하는 중'))

  const stop = await cli(['session', 'stop', id])
  check('멈춘 것을 확인한다', stop.code === 0 && stop.out.startsWith('Stopped:'))
  check('대기로 남은 글을 알린다', stop.out.includes('Queued messages: 1. They may run'))
  await sleep(3000)
  check(
    '함께 끝난 백그라운드 작업을 알리고, 프로세스도 없다',
    stop.out.includes('also ended background jobs (1)') && !napping(),
  )
  const load = await agentLoad(conn, id)
  console.log(`정지 3초 뒤: ${JSON.stringify(load)}`)
  check('멈춘 채로 있고 채팅은 열려 있다', load.working === false && (await agentPlaces(conn, id)) === 1)
  const show = await cli(['session', 'show', id])
  check('누가 멈췄는지 남는다', / Stopped: mac \/ /.test(show.out))

  const close = await cli(['session', 'close', id, '--stop'])
  check('닫는다', close.code === 0 && close.out.startsWith('Chat closed:') && (await agentPlaces(conn, id)) === 0)
  const gone = await cli(['session', 'show', id])
  check('닫힌 채팅에도 기록이 보인다', gone.code === 1 && / Closed: mac \/ /.test(gone.err))
  const twice = await cli(['session', 'close', id])
  check('다시 닫으면 이미 닫혀 있다고 답한다', twice.code === 0 && twice.out.startsWith('Already closed'))
} finally {
  await closeAgentSession(conn, id).catch(() => undefined)
  await destroyScratchWorktrees(conn).catch((e) => console.log(`정리 실패: ${(e as Error).message}`))
  await server.close().catch(() => undefined)
  rmSync(dataDir, { recursive: true, force: true })
}
console.log(`\n결과: ${results.filter(Boolean).length}/11 통과`)
process.exit(results.length === 11 && results.every(Boolean) ? 0 : 1)
