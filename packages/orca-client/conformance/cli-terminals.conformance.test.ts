import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  closeTerminalChecked,
  createTerminalOnce,
  listTerminalsPage,
  readTerminal,
  sendToTerminal,
  terminalOccupant,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// pitter terminal이 쓰는 호출. 시험용 워크트리에서 만든 터미널만 건드린다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')

let conn: OrcaConnection
let worktreeId: string
const made: string[] = []
const wait = { timeout: 30_000, interval: 500 }

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
})

afterAll(async () => {
  for (const h of made) await closeTerminalChecked(conn, h).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

const output = async (handle: string) => (await readTerminal(conn, { handle, limit: 200, screen: false })).lines
const live = async () =>
  (await listTerminalsPage(conn)).terminals.filter((t) => t.worktreeId === worktreeId && t.live).map((t) => t.handle)
async function make(command?: string) {
  const { handle } = await createTerminalOnce(conn, {
    worktreeId,
    requestId: randomUUID(),
    adopt: false,
    ...(command ? { command } : {}),
  })
  made.push(handle)
  return handle
}

test('같은 요청은 터미널 하나만 만든다', { timeout: 90_000 }, async () => {
  const before = await live()
  const a = { worktreeId, requestId: randomUUID(), title: 'krill 시험', command: 'echo KRILL_42' }
  const first = await createTerminalOnce(conn, { ...a, adopt: false })
  made.push(first.handle)
  expect(await createTerminalOnce(conn, { ...a, adopt: true })).toEqual(first)
  expect((await live()).filter((h) => !before.includes(h))).toEqual([first.handle])
  // 명령도 한 번만 실행된다. 프롬프트에 되비친 줄은 빼고 결과 줄만 센다.
  await expect
    .poll(async () => (await output(first.handle)).filter((l) => l.trim() === 'KRILL_42').length, wait)
    .toBe(1)
})

test('입력하고, 멈추고, 닫는다', { timeout: 120_000 }, async () => {
  const handle = await make()
  const says = (line: string) =>
    expect
      .poll(async () => (await output(handle)).some((l) => l.trim() === line), { ...wait, message: line })
      .toBe(true)
  await expect.poll(() => terminalOccupant(conn, handle), wait).toBe('none')
  await sendToTerminal(conn, handle, { text: 'echo SENT_2', enter: true })
  await says('SENT_2')
  await sendToTerminal(conn, handle, { text: 'sleep 600', enter: false })
  await sendToTerminal(conn, handle, { enter: true })
  await new Promise((r) => setTimeout(r, 1500))
  expect(await terminalOccupant(conn, handle)).toBe('none')
  const before = (await output(handle)).length
  await sendToTerminal(conn, handle, { interrupt: true })
  // PowerShell은 Ctrl+C 직후에 받은 글을 가끔 버린다. 스킬이 시키는 대로 프롬프트가 돌아온 뒤에 입력한다.
  await expect.poll(async () => (await output(handle)).length, wait).toBeGreaterThan(before)
  await new Promise((r) => setTimeout(r, 1000))
  await sendToTerminal(conn, handle, { text: 'echo BACK_3', enter: true })
  await says('BACK_3')
  expect((await readTerminal(conn, { handle, limit: 200, screen: true })).lines.join('\n')).toContain('BACK_3')
  expect(await closeTerminalChecked(conn, handle)).toBe(true)
  await expect.poll(live, wait).not.toContain(handle)
})

test('dev 서버처럼 node가 도는 터미널도 빨리 판정한다', { timeout: 60_000 }, async () => {
  const handle = await make('node -e "setInterval(Date,1000)"')
  await new Promise((r) => setTimeout(r, 4000))
  const at = Date.now()
  expect(await terminalOccupant(conn, handle)).toBe('none')
  // 목록의 제한(3초) 안이어야 한다.
  expect(Date.now() - at).toBeLessThan(3000)
})

test('에이전트가 도는 터미널을 알아본다', { timeout: 120_000 }, async () => {
  const handle = await make('claude')
  await expect.poll(() => terminalOccupant(conn, handle), { ...wait, timeout: 60_000 }).toBe('agent')
})
