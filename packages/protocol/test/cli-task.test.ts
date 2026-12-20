import { expect, test } from 'vitest'
import { CliTaskStart } from '../src/index.js'

const base = {
  requestId: '7d0e1c2a-0000-4000-8000-000000000001',
  title: '로그인 오류 수정',
  body: '할 일',
  agent: 'codex',
  from: { here: { cwd: '/p', real: '/p' } },
}
const ok = (over: object) => CliTaskStart.safeParse({ ...base, ...over }).success

test('장소는 지금 워크트리, 정한 워크트리, 새 워크트리 중 하나다', () => {
  expect(ok({})).toBe(true)
  expect(ok({ worktreeId: 'w' })).toBe(true)
  expect(ok({ fresh: { name: 'fix-login', from: 'w', base: 'main' }, model: 'm', host: 'mini' })).toBe(true)
  expect(ok({ worktreeId: 'w', fresh: { name: 'fix' } })).toBe(false)
})

test('이름과 기준은 git 옵션이 될 수 없고 제목은 한 줄이다', () => {
  for (const bad of [
    { fresh: { name: '-f' } },
    { fresh: { name: 'a\nb' } },
    { fresh: { name: '' } },
    { fresh: { name: 'a', base: '--force' } },
    { title: 'a\nb' },
    { title: ' ' },
    { title: 'x'.repeat(201) },
    { body: ' \n' },
    { agent: '' },
    { extra: 1 },
  ])
    expect(ok(bad), JSON.stringify(bad)).toBe(false)
})
