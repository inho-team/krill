// 실제 맥북 orca로 서버를 확인한다(Task 4 Step 5). 사용법: tsx scripts/smoke.ts
// 시험 dataDir은 /tmp/krill-b1a-dev. 끝나면 시험 워크트리를 지우고 서버를 닫는다.
// 이 컴퓨터 페어링으로 생긴 orca 기기는 출력된 id로 `orca pair revoke`한다.
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import WebSocket from 'ws'
import { loadDevHost, prepareDevHome } from '../../orca-client/conformance/dev-hosts.js'
import { createScratchWorktree, destroyScratchWorktrees } from '../../orca-client/conformance/scratch.js'
import { startKrillServer } from '../src/index.js'

const dataDir = '/tmp/krill-b1a-dev'
rmSync(dataDir, { recursive: true, force: true })
const token = randomBytes(16).toString('hex')
prepareDevHome()
const devConn = loadDevHost('macbook')
await destroyScratchWorktrees(devConn)
const wt = await createScratchWorktree(devConn)

const server = await startKrillServer({ dataDir, sessionToken: token, port: 0 })
const auth = { authorization: `Bearer ${token}` }
try {
  const local = (await (await fetch(`${server.url}/api/v1/hosts/local`, { method: 'POST', headers: auth })).json()) as {
    id: string
    state: string
  }
  console.log('이 컴퓨터:', local.state)
  const tree = (await (await fetch(`${server.url}/api/v1/hosts/${local.id}/tree`, { headers: auth })).json()) as {
    worktrees: { id: string }[]
  }[]
  console.log(
    '트리 저장소 수:',
    tree.length,
    '시험 워크트리 보임:',
    tree.some((r) => r.worktrees.some((w) => w.id === wt.id)),
  )

  const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/v1/ws?token=${token}`, { origin: server.url })
  await new Promise((r) => ws.once('open', r))
  let output = ''
  const seen = new Set<string>()
  let terminalId = ''
  const done = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`시간 초과, 출력 끝: ${output.slice(-200)}`)), 20_000)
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
  console.log('받은 메시지 종류:', [...seen].sort().join(', '))
  ws.send(JSON.stringify({ v: 1, type: 'terminal.close', hostId: local.id, terminalId }))
  await new Promise((r) => setTimeout(r, 500))
  ws.close()
  console.log('통과: 키마다 보낸 입력이 순서대로 실행됨')
} finally {
  await server.close()
  await destroyScratchWorktrees(devConn)
}
