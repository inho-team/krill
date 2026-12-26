import { readdirSync, readFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// Committed test fixtures must not contain personal paths, user names or device names.
const dir = fileURLToPath(new URL('./fixtures/', import.meta.url))

test('test fixtures contain no personal paths or names', () => {
  const personal = [userInfo().username, hostname().replace(/\.local$/, '')].filter((n) => n.length >= 3)
  for (const file of readdirSync(dir)) {
    const text = readFileSync(`${dir}${file}`, 'utf8')
    expect(text, file).not.toMatch(/\/Users\//)
    for (const name of personal) expect(text.includes(name), `${name} in ${file}`).toBe(false)
  }
})
