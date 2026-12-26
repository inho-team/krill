import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { Clients } from '../../daemon/src/clients.js'
import { cleanup, conptyDllPath, hostBinary, printLine, root, testDir, waitFor } from '../../daemon/test/helpers.js'
import { encodeCode } from '../../daemon/src/protocol.js'
import { screen, startTestServer } from './helpers.js'

const script = join(root, 'out/app/daemon.mjs')

/** Starts the real daemon as a separate process. */
async function startDaemon(dir: string, port: number) {
  const args = ['serve', '--dir', dir, '--binary', hostBinary, '--port', String(port), '--no-tailscale']
  const child = spawn(process.execPath, [script, ...args, ...(conptyDllPath ? ['--conpty', conptyDllPath] : [])], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    // Keeps the test result from depending on the user's shell settings.
    env: { ...process.env, SHELL: '/bin/sh' },
  })
  const exited = new Promise((r) => child.once('close', r))
  let log = ''
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (log += d))
  const kill = async () => {
    child.kill('SIGKILL')
    await exited
  }
  onTestFinished(kill)
  const listening = await waitFor(() => {
    const m = /127\.0\.0\.1:(\d+)/.exec(log)
    if (!m) throw new Error(`not started yet: ${log}`)
    return Number(m[1])
  })
  return { port: listening, kill }
}

test(
  'two screens keep using the same terminal even after the real daemon is killed and started again',
  { timeout: 60_000 },
  async () => {
    for (const file of [script, hostBinary])
      if (!existsSync(file)) throw new Error(`${file} is missing. Run pnpm --filter @pitter/daemon test first`)
    const dir = testDir()
    onTestFinished(() => cleanup(dir))
    const first = await startDaemon(dir, 0)
    const cwd = mkdtempSync(join(tmpdir(), 'krill-e2e-'))
    const { server, auth } = await startTestServer({
      listWorktrees: async () => ({
        truncated: false,
        worktrees: [{ id: 'wt-1', repoId: 'repo-1', branch: 'main', path: cwd, isMain: true }],
      }),
    })
    onTestFinished(() => server.close())
    const api = async (path: string, method: string, body: object) => {
      const r = await fetch(`${server.url}/api/v1${path}`, { method, headers: auth, body: JSON.stringify(body) })
      expect(r.status).toBeLessThan(300)
      return r.json() as Promise<{ id: string }>
    }
    const { id: hostId } = await api('/hosts', 'POST', { name: 'Test', pairingCode: 'x' })
    const [a, b] = [await screen(server.url), await screen(server.url)]
    const code = encodeCode({ address: '127.0.0.1', port: first.port, secret: new Clients(dir).createCode() })
    await api(`/hosts/${hostId}/daemon`, 'PUT', { code })
    const state = () => a.ofType('hosts.changed').at(-1)?.hosts[0]?.daemon?.state
    await waitFor(() => expect(state()).toBe('connected'))

    a.send({ type: 'terminal.open', reqId: 'r1', hostId, worktreeId: 'wt-1' })
    const terminalId = await waitFor(() => a.ofType('terminal.opened')[0]!.terminalId)
    const ref = { hostId, terminalId }
    const shown = (s: typeof a) =>
      s
        .ofType('terminal.data')
        .map((m) => m.data)
        .join('')
    for (const s of [a, b]) {
      s.send({ type: 'terminal.attach', reqId: 'r2', ...ref, cols: 100, rows: 30 })
      await waitFor(() => expect(s.ofType('terminal.snapshot')).not.toHaveLength(0))
    }
    a.send({ type: 'terminal.input', ...ref, data: printLine('가-', 'A') })
    for (const s of [a, b]) await waitFor(() => expect(shown(s)).toContain('가-A'))
    b.send({ type: 'terminal.input', ...ref, data: printLine('나-', 'B') })
    for (const s of [a, b]) await waitFor(() => expect(shown(s)).toContain('나-B'))

    await first.kill()
    await waitFor(() => expect(state()).toBe('disconnected'))
    const before = [a, b].map((s) => s.ofType('terminal.snapshot').length)
    await startDaemon(dir, first.port)
    await waitFor(() => expect(state()).toBe('connected'))
    // The screens get a new snapshot without doing anything, and it holds the earlier content.
    for (const [i, s] of [a, b].entries()) {
      await waitFor(() => expect(s.ofType('terminal.snapshot').length).toBeGreaterThan(before[i]!))
      expect(s.ofType('terminal.snapshot').at(-1)!.serialized).toContain('나-B')
    }
    b.send({ type: 'terminal.input', ...ref, data: printLine('다-', 'C') })
    for (const s of [a, b]) await waitFor(() => expect(shown(s)).toContain('다-C'))
    a.send({ type: 'terminal.close', ...ref })
    await waitFor(() =>
      expect(a.ofType('terminal.ended').length + b.ofType('terminal.ended').length).toBeGreaterThan(0),
    )
    expect([...a.ofType('error'), ...b.ofType('error')]).toEqual([])
  },
)
