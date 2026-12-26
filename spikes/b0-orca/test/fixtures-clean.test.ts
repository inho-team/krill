import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// Observed samples to commit are kept in observed/. out/observed/ holds the originals (not committed).
const dir = fileURLToPath(new URL('../observed/', import.meta.url))
const SECRET_FIELDS = /"(deviceToken|authToken|publicKeyB64|hostPublicKeyB64|payloadFingerprint|peerFingerprint)":\s*"(?!<redacted>)/

function personalStrings(): string[] {
  const names = [userInfo().username, hostname().replace(/\.local$/, '')]
  try {
    names.push(execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8' }).trim())
  } catch {
    // Skip if not macOS.
  }
  return names.filter((n) => n.length >= 3)
}

test('observed fixtures contain no tokens, host keys, home paths or machine names', () => {
  expect(existsSync(dir), 'the observed/ folder must exist').toBe(true)
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'))
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    const text = readFileSync(`${dir}${file}`, 'utf8')
    expect(text, file).not.toMatch(/\/Users\//)
    expect(text, file).not.toMatch(SECRET_FIELDS)
    for (const name of personalStrings()) expect(text.includes(name), `${name} in ${file}`).toBe(false)
  }
})
