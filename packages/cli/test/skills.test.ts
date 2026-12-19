import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('스킬 목록과 본문을 낸다(앱이 꺼져 있어도)', async () => {
  const list = rig({ noFile: true })
  expect(await run(['skills', 'list'], list.io)).toBe(0)
  expect(list.out()).toBe('krill-tickets\n')
  const get = rig({ noFile: true })
  expect(await run(['skills', 'get', 'krill-tickets'], get.io)).toBe(0)
  expect(get.out()).toBe(read('../src/skills/krill-tickets.md'))
})

test('모르는 스킬과 경로는 사용법 오류', async () => {
  for (const name of ['nope', '../x', '../skills/krill-tickets']) {
    const r = rig()
    expect(await run(['skills', 'get', name], r.io)).toBe(2)
    expect(r.out()).toBe('')
  }
})

test('본문에 나온 명령은 모두 실제로 받는다', async () => {
  const lines = read('../src/skills/krill-tickets.md')
    .split('\n')
    .filter((l) => /^krill (ticket|skills) /.test(l))
  expect(lines.length).toBeGreaterThanOrEqual(5)
  for (const line of lines) {
    const argv = [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!).slice(1)
    // 예시는 그대로 실행돼야 한다. 본문 파일 자리만 실제 파일로 바꾼다(stdin은 비어 있다).
    const r = rig()
    const body = join(r.dir, 'body.md')
    writeFileSync(body, '본문')
    expect(
      await run(
        argv.map((a) => (a === '/path/to/body.md' ? body : a)),
        r.io,
      ),
      `${line}\n${r.err()}`,
    ).toBe(0)
  }
})

test('설치용 안내문은 본문을 불러오게 한다', () => {
  const stub = read('../stubs/krill-tickets/SKILL.md')
  expect(stub).toMatch(/^---\nname: krill-tickets\ndescription: /)
  expect(stub).toContain('krill skills get krill-tickets')
  // 명령이 없어도 맡은 작업은 계속하고 티켓 갱신만 건너뛴다.
  expect(stub).toContain('continue the work itself')
})
