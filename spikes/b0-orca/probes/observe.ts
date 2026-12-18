import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SECRET_KEYS = /token|secret|publickey|hostkey|fingerprint|authtoken|privatekey/i

/** 관찰값에서 토큰·키·홈 경로를 가린다. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '<redacted>' : redact(v)])
    )
  }
  if (typeof value === 'string') return value.replace(/\/Users\/[^/\s"]+/g, '~')
  return value
}

export function observe(host: string, name: string, value: unknown): void {
  const dir = fileURLToPath(new URL('../out/observed/', import.meta.url))
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}${host}-${name}.json`, `${JSON.stringify(redact(value), null, 2)}\n`)
}

export function probeHost(): string {
  const host = process.env.B0_HOST
  if (!host) throw new Error('B0_HOST 환경 변수로 대상 호스트(예: macbook)를 지정한다.')
  return host
}
