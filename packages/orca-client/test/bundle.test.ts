import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))

type BundleReport = { inputsFromClone: number; externalPackages: string[]; unresolved: string[] }

function runBundleReport(): BundleReport {
  execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: root, stdio: 'pipe' })
  return JSON.parse(readFileSync(`${root}out/bundle-report.json`, 'utf8')) as BundleReport
}

test('orca client entry bundles with no unresolved imports', () => {
  const report = runBundleReport()
  expect(report.unresolved).toEqual([])
  expect(report.inputsFromClone).toBeGreaterThan(0)
  expect(report.externalPackages).toContain('zod')
})

test('bundled orca client loads in node and exposes the entry functions', async () => {
  runBundleReport()
  const orca = (await import(`${root}out/orca.mjs`)) as Record<string, unknown>
  for (const name of [
    'sendRemoteRuntimeRequestOnSocket',
    'subscribeRemoteRuntimeTransport',
    'parsePairingCode',
    'exchangeRemotePairingTicket',
    'pairedRuntimeConnectionFromOffer',
    'structuredAgentSessionCreateParams',
    'structuredAgentSessionPayloadFingerprint',
    'createStructuredAgentSessionOperationId',
    'structuredAgentSessionMessageSendMutation',
    'recognizeAgentProcess',
    'pipeUpstreamToClient',
  ]) {
    expect(typeof orca[name], name).toBe('function')
  }
})

test('bundled orca client loads in plain node outside vitest', () => {
  runBundleReport()
  const out = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const m = await import(${JSON.stringify(`${root}out/orca.mjs`)}); console.log(typeof m.parsePairingCode)`,
    ],
    { encoding: 'utf8' },
  )
  expect(out.trim()).toBe('function')
})

test('bundled orca client exposes the tunnel client surface', async () => {
  runBundleReport()
  const orca = (await import(`${root}out/orca.mjs`)) as Record<string, unknown>
  expect(typeof orca.BrowserNetworkTunnelClient).toBe('function')
  expect(orca.BrowserNetworkTunnelEvent).toBeDefined()
  expect(typeof (orca.BrowserNetworkTunnelEvent as { safeParse: unknown }).safeParse).toBe('function')
  expect(orca.NETWORK_PORT_FORWARD_RUNTIME_CAPABILITY).toBe('network.portForward.v1')
  expect(orca.BROWSER_NETWORK_TUNNEL_WINDOW_V2_CAPABILITY).toBe('network.browserTunnel.window.v2')
})
