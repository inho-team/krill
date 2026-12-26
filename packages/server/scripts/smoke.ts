// Checks the server against the real orca on the local Mac (Task 4 Step 5). Usage: tsx scripts/smoke.ts
// The test dataDir is /tmp/krill-b1a-dev. At the end it deletes the test worktree and closes the server.
// Revoke the orca device created by pairing this computer with `orca pair revoke`, using the printed id.
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import WebSocket from 'ws'
import { loadDevHost, prepareDevHome } from '../../orca-client/conformance/dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from '../../orca-client/conformance/scratch.js'
import { startPitterServer } from '../src/index.js'

const dataDir = '/tmp/krill-b1a-dev'
rmSync(dataDir, { recursive: true, force: true })
const token = randomBytes(16).toString('hex')
prepareDevHome()
const devConn = loadDevHost('macbook')
const wt = await prepareScratchWorktree(devConn)

const server = await startPitterServer({ dataDir, sessionToken: token, port: 0 })
const auth = { authorization: `Bearer ${token}` }
try {
  const local = (await (await fetch(`${server.url}/api/v1/hosts/local`, { method: 'POST', headers: auth })).json()) as {
    id: string
    state: string
  }
  console.log('this computer:', local.state)
  const tree = (await (await fetch(`${server.url}/api/v1/hosts/${local.id}/tree`, { headers: auth })).json()) as {
    worktrees: { id: string }[]
  }[]
  console.log(
    'repositories in the tree:',
    tree.length,
    'test worktree visible:',
    tree.some((r) => r.worktrees.some((w) => w.id === wt.id)),
  )

  const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/v1/ws?token=${token}`, { origin: server.url })
  await new Promise((r) => ws.once('open', r))
  let output = ''
  const seen = new Set<string>()
  let terminalId = ''
  const done = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out, end of output: ${output.slice(-200)}`)), 20_000)
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as { type: string; terminalId?: string; data?: string; message?: string }
      seen.add(m.type)
      if (m.type === 'error') console.log('error', m.message)
      if (m.type === 'terminal.opened' && m.terminalId) {
        terminalId = m.terminalId
        ws.send(
          JSON.stringify({
            v: 1,
            type: 'terminal.attach',
            reqId: 'a',
            hostId: local.id,
            terminalId,
            cols: 90,
            rows: 25,
          }),
        )
        setTimeout(() => {
          for (const ch of 'echo krill-$((20+22))\r')
            ws.send(JSON.stringify({ v: 1, type: 'terminal.input', hostId: local.id, terminalId, data: ch }))
        }, 1500)
      }
      if (m.type === 'terminal.data') output += m.data
      if (output.includes('krill-42')) {
        clearTimeout(timer)
        resolve()
      }
    })
  })
  ws.send(JSON.stringify({ v: 1, type: 'terminal.open', reqId: 'o', hostId: local.id, worktreeId: wt.id }))
  await done
  console.log('message types received:', [...seen].sort().join(', '))
  ws.send(JSON.stringify({ v: 1, type: 'terminal.close', hostId: local.id, terminalId }))
  await new Promise((r) => setTimeout(r, 500))
  ws.close()
  console.log('pass: input sent key by key ran in order')
} finally {
  await server.close()
  await destroyScratchWorktrees(devConn)
}
