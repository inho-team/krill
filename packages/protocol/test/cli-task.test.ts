import { expect, test } from 'vitest'
import { CliTaskStart } from '../src/index.js'

const base = {
  requestId: '7d0e1c2a-0000-4000-8000-000000000001',
  title: 'Fix login error',
  body: 'To do',
  agent: 'codex',
  from: { here: { cwd: '/p', real: '/p' } },
}
const ok = (over: object) => CliTaskStart.safeParse({ ...base, ...over }).success

test('the place is one of the current worktree, a chosen worktree or a new worktree', () => {
  expect(ok({})).toBe(true)
  expect(ok({ worktreeId: 'w' })).toBe(true)
  expect(ok({ fresh: { name: 'fix-login', from: 'w', base: 'main' }, model: 'm', host: 'mini' })).toBe(true)
  expect(ok({ worktreeId: 'w', fresh: { name: 'fix' } })).toBe(false)
})

test('name and base cannot be git options, and the title is one line', () => {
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
