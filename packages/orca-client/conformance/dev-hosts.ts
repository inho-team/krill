// 적합성 시험용 기기 저장(서버의 krill.db와 따로). ~/.krill-dev/conformance-hosts.json, 파일 0600·폴더 0700.
// 페어링 코드는 orca pair 출력에서 바로 넘기고 어디에도 쓰지 않는다.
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
  if (!host) throw new Error(`적합성 시험 기기 '${name}'가 없다. pair-dev로 먼저 페어링한다.`)
  return host.connection
}

/** orca pair를 (필요하면 ssh로) 실행해 받은 코드로 바로 페어링하고 저장한다. */
export async function pairDevHost(name: string, address: string, ssh?: string): Promise<{ deviceId?: string }> {
  const args = ['pair', '--address', address, '--json']
  const out = ssh
    ? execFileSync('ssh', [ssh, 'orca', ...args], { encoding: 'utf8' })
    : execFileSync('orca', args, { encoding: 'utf8' })
  return await savePairing(name, out)
}

/**
 * `orca pair --json` 출력으로 페어링하고 저장한다. ssh가 없는 기기는 그 기기의 orca 터미널에서
 * 받은 출력을 표준 입력으로 넘긴다(pair-dev.ts --stdin). 코드는 출력하지 않는다.
 */
export async function savePairing(name: string, pairJson: string): Promise<{ deviceId?: string }> {
  prepareDevHome()
  const parsed = JSON.parse(pairJson) as { result?: { pairingUrl?: string; deviceId?: string } }
  const code = parsed.result?.pairingUrl
  if (!code) throw new Error('orca pair 출력에 pairingUrl이 없다.')
  const { connection } = await pairFromCode(code)
  const hosts = readHosts()
  const deviceId = parsed.result?.deviceId
  hosts[name] = { connection, pairedAt: new Date().toISOString(), ...(deviceId ? { deviceId } : {}) }
  writeFileSync(hostsFile(), `${JSON.stringify(hosts, null, 2)}\n`, { mode: 0o600 })
  chmodSync(hostsFile(), 0o600)
  return deviceId ? { deviceId } : {}
}
