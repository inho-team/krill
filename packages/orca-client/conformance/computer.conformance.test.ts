import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { computerNotSent, orcaComputer, showTree, treeElements, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// Assumptions of computer control. Run over a connection with the control permission (orca pair --grant-desktop-control).
// To leave the user's documents alone, app control runs only on this computer, only while TextEdit is closed, and only on a test file.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName)
  throw new Error(
    'Set the name of a device with the control permission with PITTER_CONFORMANCE_HOST (for example macbook-cu).',
  )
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

test('reads the app list and permission state', async () => {
  const info = await orcaComputer.info(conn)
  expect(['darwin', 'win32']).toContain(info.platform)
  expect(info.missing).toEqual([])
  const apps = await orcaComputer.apps(conn)
  expect(apps.length).toBeGreaterThan(0)
  expect(apps.filter((a) => a.id === null)).toEqual([])
  expect(await orcaComputer.tellsDisabled(conn)).toBe(true)
})

test.runIf(LOCAL)(
  'reads and types in a test window, sends no action impossible in background',
  { timeout: 60_000 },
  async () => {
    if (pids().length) throw new Error("TextEdit is already open. Not testing, to leave the user's documents alone.")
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
  },
)
