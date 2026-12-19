import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  callOrca,
  closeTerminal,
  createTerminal,
  listRepos,
  listTerminals,
  listWorktrees,
  OrcaStatusShape,
  openTerminalStream,
  sendInput,
  updateViewport,
  type OrcaConnection,
  type TerminalEnd,
  type TerminalSnapshot,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

const hostName = process.env.KRILL_CONFORMANCE_HOST
if (!hostName) throw new Error('KRILL_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')

const CLIENT = 'krill-conformance'
let conn: OrcaConnection
let worktreeId: string
// Windows 기기는 PowerShell이 기본 셸이라 stty가 없다.
let windows = false

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  const wt = await prepareScratchWorktree(conn)
  worktreeId = wt.id
  windows = /^[A-Za-z]:[\\/]/.test(wt.path)
})

afterAll(async () => {
  if (conn) await destroyScratchWorktrees(conn)
})

/** 받은 출력을 모으고, 원하는 글이 나올 때까지 기다린다. */
function collector() {
  let output = ''
  let snapshot: TerminalSnapshot | undefined
  let ended: TerminalEnd | undefined
  const waiters: (() => void)[] = []
  const poke = () => waiters.splice(0).forEach((w) => w())
  const until = (ok: () => boolean, what: string, ms = 20_000) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${what}: ${ms}ms 안에 오지 않았다. 출력 끝: ${output.slice(-200)}`)),
        ms,
      )
      const check = () => {
        if (ok()) {
          clearTimeout(timer)
          resolve()
        } else if (ended && !ok()) {
          clearTimeout(timer)
          reject(new Error(`${what}: 스트림이 끝났다 ${JSON.stringify(ended)}`))
        } else waiters.push(check)
      }
      check()
    })
  return {
    sink: {
      onSnapshot: (s: TerminalSnapshot) => ((snapshot = s), poke()),
      onData: (d: string) => ((output += d), poke()),
      onResize: () => poke(),
      onEnd: (e: TerminalEnd) => ((ended = e), poke()),
    },
    output: () => output,
    snapshot: () => snapshot,
    ended: () => ended,
    until,
  }
}

test('status.get이 앱 버전과 프로토콜을 준다', async () => {
  const status = await callOrca(conn, 'status.get', undefined, OrcaStatusShape)
  expect(status.appVersion).toMatch(/^\d+\.\d+\.\d+/)
  expect(typeof status.runtimeProtocolVersion).toBe('number')
})

test('저장소·워크트리·터미널 목록 모양이 맞다', async () => {
  const repos = await listRepos(conn)
  expect(repos.length).toBeGreaterThan(0)
  const { worktrees } = await listWorktrees(conn)
  expect(worktrees.some((w) => w.id === worktreeId)).toBe(true)
  await listTerminals(conn)
})

test('터미널: 구독 첫 화면 → 입력 → 출력 → 크기 변경 → 닫으면 끝', async () => {
  const { handle } = await createTerminal(conn, worktreeId, 'krill-conformance')
  const c = collector()
  const stream = await openTerminalStream(conn, handle, { clientId: CLIENT, cols: 80, rows: 24 }, c.sink)
  try {
    await c.until(() => c.snapshot() !== undefined, '첫 화면')
    expect(c.snapshot()).toMatchObject({ cols: 80, rows: 24 })
    // 셸이 계산해야 나오는 값으로 확인한다(입력이 되찍히기만 해서는 통과하지 않게).
    await sendInput(conn, handle, 'echo krill-$((20+22))\r', CLIENT)
    await c.until(() => c.output().includes('krill-42'), '명령 출력')
    const vp = await updateViewport(conn, handle, 100, 30, CLIENT)
    expect(vp).toBeTruthy()
    const sizeCmd = windows
      ? '"$($Host.UI.RawUI.WindowSize.Height) $($Host.UI.RawUI.WindowSize.Width)"\r'
      : 'stty size\r'
    await sendInput(conn, handle, sizeCmd, CLIENT)
    await c.until(() => c.output().includes('30 100'), '바뀐 크기')
    await closeTerminal(conn, handle)
    await c.until(() => c.ended() !== undefined, '닫힘 알림')
    expect(c.ended()).toEqual({ reason: 'end' })
  } finally {
    stream.close()
  }
})

test('만든 터미널이 목록에 live로 보인다', async () => {
  const { handle } = await createTerminal(conn, worktreeId, 'krill-conformance-list')
  try {
    const terminals = await listTerminals(conn)
    expect(terminals.find((t) => t.handle === handle)).toMatchObject({ worktreeId, live: true })
  } finally {
    await closeTerminal(conn, handle)
  }
})
