import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { computerNotSent, orcaComputer, showTree, treeElements, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// 컴퓨터 제어의 전제. 조작 권한이 든 연결(orca pair --grant-desktop-control)로 돌린다.
// 사용자의 문서를 건드리지 않게, 앱 조작은 이 컴퓨터에서 TextEdit이 꺼져 있을 때만 시험 파일로 한다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 조작 권한이 든 기기 이름을 정한다(예: macbook-cu).')
const LOCAL = process.env.PITTER_CONFORMANCE_LOCAL_TEXTEDIT === '1'

const pids = () => {
  try {
    return execFileSync('pgrep', ['-x', 'TextEdit'], { encoding: 'utf8' }).trim().split('\n').map(Number)
  } catch {
    return []
  }
}
let conn: OrcaConnection
beforeAll(() => {
  prepareDevHome()
  conn = loadDevHost(hostName)
})

test('앱 목록과 권한 상태를 읽는다', async () => {
  const info = await orcaComputer.info(conn)
  expect(['darwin', 'win32']).toContain(info.platform)
  expect(info.missing).toEqual([])
  const apps = await orcaComputer.apps(conn)
  expect(apps.length).toBeGreaterThan(0)
  expect(apps.filter((a) => a.id === null)).toEqual([])
  expect(await orcaComputer.tellsDisabled(conn)).toBe(true)
})

test.runIf(LOCAL)('시험 창을 읽고 입력하고, 뒤에서 할 수 없는 동작은 보내지 않는다', { timeout: 60_000 }, async () => {
  if (pids().length) throw new Error('TextEdit이 이미 켜져 있다. 사용자의 문서를 건드리지 않게 시험하지 않는다.')
  const file = join(mkdtempSync(join(tmpdir(), 'krill-computer-')), 'krill-conf.txt')
  writeFileSync(file, 'first\n')
  execFileSync('open', ['-g', '-a', 'TextEdit', file])
  try {
    await expect.poll(() => pids().length, { timeout: 10_000 }).toBe(1)
    const pid = pids()[0]!
    const app = `pid:${pid}`
    await expect
      .poll(async () => (await orcaComputer.windows(conn, app).catch(() => ({ windows: [] }))).windows.length, {
        timeout: 10_000,
      })
      .toBeGreaterThan(0)
    const { windows } = await orcaComputer.windows(conn, app)
    const mine = windows.find((w) => w.title.startsWith('krill-conf'))!
    const t = { app, session: 'krill-conformance', window: mine.id! }
    const s = await orcaComputer.read(conn, t, { shot: true })
    expect(s.app).toMatchObject({ id: 'com.apple.TextEdit', pid })
    expect(s.shot!.jpeg.startsWith('/9j/')).toBe(true)
    if (process.env.PITTER_SHOW) console.log(showTree(treeElements(s.treeText), {}).text)
    const area = treeElements(s.treeText).find((e) => e.label.includes('first'))!
    const set = await orcaComputer.act(conn, t, { kind: 'set', element: area.index, text: 'second' })
    expect(set).toMatchObject({ verified: true, front: false })
    expect(showTree(treeElements(set.state.treeText), { find: 'second' }).shown).toBeGreaterThan(0)
    const typed = await orcaComputer.act(conn, t, { kind: 'type', element: area.index, text: ' third' })
    expect(typed.state.treeText).toContain('third')
    const refused = await orcaComputer
      .act(conn, t, { kind: 'click', at: { x: 40, y: 80 }, button: 'right' })
      .catch((e: unknown) => e)
    expect(refused).toMatchObject({ code: 'background_unavailable' })
    expect(computerNotSent(refused)).toBe(true)
  } finally {
    for (const pid of pids()) process.kill(pid, 'SIGTERM')
  }
})
