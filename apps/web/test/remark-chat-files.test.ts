import { expect, test } from 'vitest'
import { chatFileTarget } from '../src/agent/remark-chat-files.js'

test('reads paths and file URIs in chat as a file, line and column in the worktree', () => {
  expect(chatFileTarget('./dir/a%20b.md#L3C2')).toEqual({ path: 'dir/a b.md', line: 3, column: 2 })
  expect(chatFileTarget('file:///workspace/한글.ts:4', '/workspace')).toEqual({ path: '한글.ts', line: 4 })
  expect(chatFileTarget('C:\\Work\\main.rs:2:1', 'c:/work')).toEqual({ path: 'main.rs', line: 2, column: 1 })
  expect(chatFileTarget('/workspace/a.md#L3-L5', '/workspace')).toEqual({ path: 'a.md', line: 3 })
})

test('does not read external addresses, paths outside the worktree or badly encoded names as files', () => {
  for (const url of [
    'https://example.com/a.md',
    'javascript:alert(1)',
    'data:text/plain,hello',
    'file://other/workspace/a.md',
    '//host/a.md',
    '/workspace2/a.md',
    '../a.md',
    '%2e%2e/a.md',
    '/workspace/../a.md',
    '.git/config',
    '%00.md',
    '%ff.md',
    'README.md?query',
  ]) {
    expect(chatFileTarget(url, '/workspace'), url).toBeUndefined()
  }
})
