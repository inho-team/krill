// A real Pitter server for terminal and agent e2e (PITTER_E2E_HOST=<conformance test device name>).
// - Creates no new pairing in orca and reuses the conformance test connection saved in ~/.krill-dev.
// - Shows only the hidden test repository (krill-conformance) in the tree, so repositories in daily use do not appear on screen or in captures.
// - Creates one test worktree at start, and on SIGTERM deletes the test worktree and closes.
import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as orca from '../../../packages/orca-client/src/index.js'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import {
  destroyScratchWorktrees,
  prepareScratchWorktree,
  SCRATCH_REPO,
} from '../../../packages/orca-client/conformance/scratch.js'
import { startPitterServer } from '../../../packages/server/src/index.js'
import { realOrcaDeps } from '../../../packages/server/src/orca/orca-deps.js'
import { systemTailscaleExec } from '../../../packages/server/src/remote/tailscale.js'
import { E2E_EXT_PORT, E2E_PHONE_MINUTE_MS, E2E_PORT, E2E_TOKEN } from './real-env.js'

/** A fake control code used to test another device as if it were this computer. */
const CONTROL_CODE = 'orca://pair?e2e-control'
const hostName = process.env.PITTER_E2E_HOST
if (!hostName) throw new Error('PITTER_E2E_HOST is not set.')
// Tests that chose a separate port also use a separate data folder (so they do not delete each other's).
const dataDir = process.env.PITTER_E2E_PORT ? `/tmp/krill-b1a-e2e-${E2E_PORT}` : '/tmp/krill-b1a-e2e'
rmSync(dataDir, { recursive: true, force: true })
prepareDevHome()
const conn = loadDevHost(hostName)
const scratch = await prepareScratchWorktree(conn)

const real = realOrcaDeps()
/** The test repository shown in the tree. PR tests pick the test repository on GitHub. */
const SHOWN_REPO = process.env.PITTER_E2E_REPO ?? SCRATCH_REPO
const isScratch = (s: { worktreeId: string }) => s.worktreeId === scratch.id
// The device pane also shows only test devices (krill-conf-sim-*, krill-conf-avd-*). Simulators and AVDs in daily use are not listed.
const isConfDevice = (name: string) => name.startsWith('krill-conf-')
const server = await startPitterServer({
  dataDir,
  sessionToken: E2E_TOKEN,
  port: E2E_PORT,
  webRoot: fileURLToPath(new URL('../dist', import.meta.url)),
  log: () => {},
  externalPort: E2E_EXT_PORT,
  phoneMinuteMs: E2E_PHONE_MINUTE_MS,
  // Fake tailscale: answers only the status, and serve does nothing (does not touch the real Tailscale).
  // Only for simulator checks, PITTER_E2E_TAILSCALE=real turns on the real serve (and off at the end).
  tailscale:
    process.env.PITTER_E2E_TAILSCALE === 'real'
      ? systemTailscaleExec()
      : async (args) =>
          args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'krill-e2e.example.ts.net.' } }) : '',
  orca: {
    ...real,
    // Uses the client key of the conformance test connection as is.
    setOrcaClientHome: () => {},
    localPairingCode: async () => 'e2e',
    ...(hostName === 'macbook'
      ? {}
      : {
          localControlPairing: async () => ({ code: CONTROL_CODE, deviceId: 'e2e' }),
          revokeLocalPairing: async () => {},
        }),
    pairFromCode: async (code) => {
      // A control-only pairing for when app control is turned on. This computer creates a real one; another device uses a saved control connection.
      if (code === CONTROL_CODE) return { connection: loadDevHost(`${hostName}-cu`), status: undefined as never }
      if (code !== 'e2e') return await real.pairFromCode(code)
      const status = await orca.callOrca(conn, 'status.get', undefined, orca.OrcaStatusShape)
      return { connection: conn, status }
    },
    // The agent list also shows only sessions in the test worktree (so chats in daily use do not appear on screen or in captures).
    listOpenAgents: async (c) => {
      const r = await real.listOpenAgents(c)
      return { ...r, agents: r.agents.filter(isScratch) }
    },
    subscribeAgentStatus: (c, hostId, sink) =>
      real.subscribeAgentStatus(c, hostId, {
        ...sink,
        onSnapshot: (list) => sink.onSnapshot(list.filter(isScratch)),
        onStatus: (s) => isScratch(s) && sink.onStatus(s),
      }),
    emulator: {
      ...real.emulator,
      listDevices: async (c) => (await real.emulator.listDevices(c)).filter((d) => isConfDevice(d.name)),
      // PITTER_E2E_ANDROID=1: finds the test AVD through the tunnel's adb even when that device's orca cannot find the SDK (for example a path without ANDROID_HOME).
      availability: async (c) => {
        const a = await real.emulator.availability(c)
        return process.env.PITTER_E2E_ANDROID === '1' && !a.android.sdkFound
          ? { ...a, android: { sdkFound: true, message: 'Ready' } }
          : a
      },
    },
    // Of the running emulators in the tunnel's adb, only test AVDs show (other sessions' emulators are only read and hidden).
    adb: (open) => {
      const adb = real.adb(open)
      return Object.assign(Object.create(adb) as typeof adb, {
        devices: async () => {
          const out = []
          for (const d of await adb.devices())
            if (d.state === 'device' && isConfDevice(await adb.avdName(d.serial).catch(() => ''))) out.push(d)
          return out
        },
      })
    },
    listRepos: async (c) =>
      (await real.listRepos(c))
        .filter((r) => r.path.replace(/\\/g, '/').endsWith(`/${SHOWN_REPO}`))
        .map((r) => ({ ...r, hidden: false })),
  },
})
if (server.port !== E2E_PORT) throw new Error(`Port ${E2E_PORT} is not available (got port ${server.port}).`)
await fetch(`${server.url}/api/v1/hosts/local`, {
  method: 'POST',
  headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'E2E' }),
})
// Turns on remote access and sets the shortest restore delay (1 minute = 2 seconds).
await fetch(`${server.url}/api/v1/remote`, {
  method: 'PATCH',
  headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ enabled: true, restoreMinutes: 1 }),
})
console.log(`e2e server ready: ${server.url}`)

let closing = false
const shutdown = async () => {
  if (closing) return
  closing = true
  // Turns off the real serve if it was on.
  if (process.env.PITTER_E2E_TAILSCALE === 'real')
    await fetch(`${server.url}/api/v1/remote`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    }).catch(() => undefined)
  await destroyScratchWorktrees(conn).catch((e: unknown) => console.error('Failed to clean up test worktrees', e))
  await server.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())
