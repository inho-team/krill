// Device storage for conformance tests (separate from the server's krill.db). ~/.krill-dev/conformance-hosts.json, file 0600, folder 0700.
// The pairing code is passed straight from the orca pair output and is not written anywhere.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pairFromCode, setOrcaClientHome, type OrcaConnection } from '../src/index.js'

export function devHome(): string {
  return process.env.PITTER_DEV_HOME ?? join(homedir(), '.krill-dev')
}

type DevHosts = Record<string, { connection: OrcaConnection; pairedAt: string; deviceId?: string }>

function hostsFile(): string {
  return join(devHome(), 'conformance-hosts.json')
}

function readHosts(): DevHosts {
  return existsSync(hostsFile()) ? (JSON.parse(readFileSync(hostsFile(), 'utf8')) as DevHosts) : {}
}

export function prepareDevHome(): void {
  mkdirSync(devHome(), { recursive: true, mode: 0o700 })
  chmodSync(devHome(), 0o700)
  setOrcaClientHome(join(devHome(), 'orca-client'))
}

export function loadDevHost(name: string): OrcaConnection {
  const host = readHosts()[name]
  if (!host) throw new Error(`There is no conformance test device '${name}'. Pair it first with pair-dev.`)
  return host.connection
}

/** Runs orca pair (through ssh if needed), pairs right away with the received code and saves. */
export async function pairDevHost(name: string, address: string, ssh?: string): Promise<{ deviceId?: string }> {
  const args = ['pair', '--address', address, '--json']
  const out = ssh
    ? execFileSync('ssh', [ssh, 'orca', ...args], { encoding: 'utf8' })
    : execFileSync('orca', args, { encoding: 'utf8' })
  return await savePairing(name, out)
}

/**
 * Pairs from `orca pair --json` output and saves. For devices without ssh, pass the output received in that device's orca terminal
 * through standard input (pair-dev.ts --stdin). The code is not printed.
 */
export async function savePairing(name: string, pairJson: string): Promise<{ deviceId?: string }> {
  prepareDevHome()
  const parsed = JSON.parse(pairJson) as { result?: { pairingUrl?: string; deviceId?: string } }
  const code = parsed.result?.pairingUrl
  if (!code) throw new Error('The orca pair output has no pairingUrl.')
  const { connection } = await pairFromCode(code)
  const hosts = readHosts()
  const deviceId = parsed.result?.deviceId
  hosts[name] = { connection, pairedAt: new Date().toISOString(), ...(deviceId ? { deviceId } : {}) }
  writeFileSync(hostsFile(), `${JSON.stringify(hosts, null, 2)}\n`, { mode: 0o600 })
  chmodSync(hostsFile(), 0o600)
  return deviceId ? { deviceId } : {}
}
