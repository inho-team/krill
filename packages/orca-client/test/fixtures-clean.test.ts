import { readdirSync, readFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// 커밋하는 시험 표본에 개인 경로·사용자 이름·기기 이름이 없어야 한다.
const dir = fileURLToPath(new URL('./fixtures/', import.meta.url))

test('시험 표본에 개인 경로·이름이 없다', () => {
  const personal = [userInfo().username, hostname().replace(/\.local$/, '')].filter((n) => n.length >= 3)
  for (const file of readdirSync(dir)) {
    const text = readFileSync(`${dir}${file}`, 'utf8')
    expect(text, file).not.toMatch(/\/Users\//)
    for (const name of personal) expect(text.includes(name), `${file}에 ${name}`).toBe(false)
  }
})
