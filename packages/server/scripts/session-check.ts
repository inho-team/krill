// Real check of pitter session stop and close. Uses a server on a temporary dataDir and the pitter command, on just one Claude chat newly opened in the test repository.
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
// Use a separate name so worktrees made by other tests on the same device are not deleted.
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
/** The command the chat starts in the background. This number identifies the process. */
const NAP = `sleep ${200 + (process.pid % 97)}.${process.pid}`
const napping = () => execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).split('\n').includes(NAP)
const server = await startPitterServer({ dataDir, sessionToken: token, port: 0, externalPort: 0, cliPort: 0, orca })
const mask = (s: string) =>
  s
    .replaceAll(wt.id, '<test worktree>')
    .replaceAll(id, '<test chat>')
    .replace(/\/Users\/[^/\s"]+/g, '~')

async function cli(args: string[], me = '') {
  // The server runs in the same process, so do not block while waiting.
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
  console.log(`${ok ? 'pass' : 'fail'}: ${what}`)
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
  // Wait until the background work shows up. Check the rest even if it does not.
  for (let i = 0; i < 25 && !(await agentLoad(conn, id)).background; i++) await sleep(1000)
  await sleep(2000)
  await sendToAgent(conn, { id, requestId: randomUUID(), text: 'Reply with only: QUEUED' })
  console.log(`before the stop: ${JSON.stringify(await agentLoad(conn, id))}`)

  check('background work is running', napping())

  const self = await cli(['session', 'stop', id], id)
  check('refuses itself', self.code === 1 && self.err.includes('yourself'))
  const busy = await cli(['session', 'close', id])
  check('does not close while working', busy.code === 1 && busy.err.includes('still working'))

  const stop = await cli(['session', 'stop', id])
  check('confirms the stop', stop.code === 0 && stop.out.startsWith('Stopped:'))
  check('reports text left in the queue', stop.out.includes('Queued messages: 1. They may run'))
  await sleep(3000)
  check(
    'reports the background work that ended with it, and the process is gone',
    stop.out.includes('also ended background jobs (1)') && !napping(),
  )
  const load = await agentLoad(conn, id)
  console.log(`3 seconds after the stop: ${JSON.stringify(load)}`)
  check('stays stopped and the chat stays open', load.working === false && (await agentPlaces(conn, id)) === 1)
  const show = await cli(['session', 'show', id])
  check('records who stopped it', / Stopped: mac \/ /.test(show.out))

  const close = await cli(['session', 'close', id, '--stop'])
  check('closes', close.code === 0 && close.out.startsWith('Chat closed:') && (await agentPlaces(conn, id)) === 0)
  const gone = await cli(['session', 'show', id])
  check('a closed chat still shows the record', gone.code === 1 && / Closed: mac \/ /.test(gone.err))
  const twice = await cli(['session', 'close', id])
  check('closing again says it is already closed', twice.code === 0 && twice.out.startsWith('Already closed'))
} finally {
  await closeAgentSession(conn, id).catch(() => undefined)
  await destroyScratchWorktrees(conn).catch((e) => console.log(`cleanup failed: ${(e as Error).message}`))
  await server.close().catch(() => undefined)
  rmSync(dataDir, { recursive: true, force: true })
}
console.log(`\nResult: ${results.filter(Boolean).length}/11 passed`)
process.exit(results.length === 11 && results.every(Boolean) ? 0 : 1)
