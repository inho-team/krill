import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PairedRuntimeConnection } from './orca-runtime.js'

export type B0Host = {
  name: string
  connection: PairedRuntimeConnection
  pairedAt: string
  pairingKind: 'access-link' | 'mobile'
}

export function defaultB0Home(): string {
  return process.env.KRILL_B0_HOME ?? join(homedir(), '.krill-b0')
}

function readAll(home: string): Record<string, B0Host> {
  const file = join(home, 'hosts.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, B0Host>) : {}
}

export function saveHost(host: B0Host, home = defaultB0Home()): void {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  chmodSync(home, 0o700)
  const all = { ...readAll(home), [host.name]: host }
  const file = join(home, 'hosts.json')
  const tmp = `${file}.tmp`
  writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, file)
  chmodSync(file, 0o600)
}

export function loadHost(name: string, home = defaultB0Home()): B0Host {
  const host = readAll(home)[name]
  if (!host) {
    throw new Error(`krill-b0 host '${name}' is not in ${join(home, 'hosts.json')}. Pair it first with scripts/pair.mjs.`)
  }
  return host
}
