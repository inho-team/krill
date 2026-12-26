import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { fileURLToPath } from 'node:url'

const SECRET_KEYS = /token|secret|publickey|hostkey|fingerprint|privatekey|machinename|hostname|displayname|label|email|address|endpoint|installationid/i

function personalStrings(): string[] {
  const names = [userInfo().username, hostname().replace(/\.local$/, '')]
  try {
    names.push(execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8' }).trim())
  } catch {
    // Skip if not macOS.
  }
  return [...new Set(names.filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length)
}
const PERSONAL = personalStrings()

/** Masks tokens, keys, addresses, device names and home paths in observed values. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '<redacted>' : redact(v)])
    )
  }
  if (typeof value === 'string') {
    let out = value.replace(/\/Users\/[^/\s"]+/g, '~')
    for (const name of PERSONAL) out = out.split(name).join('<machine>')
    return out
  }
  return value
}

export function observe(host: string, name: string, value: unknown): void {
  const dir = fileURLToPath(new URL('../out/observed/', import.meta.url))
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}${host}-${name}.json`, `${JSON.stringify(redact(value), null, 2)}\n`)
}

export function probeHost(): string {
  const host = process.env.B0_HOST
  if (!host) throw new Error('Set the target host (for example macbook) with the B0_HOST environment variable.')
  return host
}
