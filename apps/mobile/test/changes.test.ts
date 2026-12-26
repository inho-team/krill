import type { GitChange, GitStatus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { commitBlock, diffView, groupChanges, marksIn, partlyStaged, pausedOf } from '../src/state/changes'

const change = (path: string, area: GitChange['area'], more: Partial<GitChange> = {}): GitChange => ({
  path,
  status: 'M',
  area,
  ...more,
})
const status = (changes: GitChange[], more: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'feat/x',
  head: 'a'.repeat(40),
  hasUpstream: true,
  ahead: 0,
  behind: 0,
  changes,
  operation: 'unknown',
  ...more,
})

test('splits changes into conflicts, staged and unstaged', () => {
  const g = groupChanges(
    status([
      change('b.ts', 'unstaged'),
      change('a.ts', 'staged'),
      change('new.ts', 'untracked', { status: 'U' }),
      change('a.ts', 'unstaged'),
      change('c.ts', 'unstaged', { conflict: ['resolved'] }),
    ]),
  )
  expect(g.conflicts.map((c) => c.path)).toEqual(['c.ts'])
  expect(g.staged.map((c) => c.path)).toEqual(['a.ts'])
  expect(g.rest.map((c) => c.path)).toEqual(['a.ts', 'b.ts', 'new.ts'])
  expect(partlyStaged(g)).toEqual(['a.ts'])
})

test('reports in order why a commit is not possible', () => {
  const staged = [change('a.ts', 'staged')]
  expect(commitBlock(status([change('a.ts', 'unstaged')]), 'm')).toBe('nothing')
  expect(commitBlock(status(staged), '  ')).toBe('message')
  expect(commitBlock(status(staged), 'm')).toBeUndefined()
  expect(commitBlock(status(staged, { operation: 'rebase' }), 'm')).toBe('paused')
  expect(commitBlock(status([...staged, change('c.ts', 'unstaged', { conflict: [] })]), 'm')).toBe('conflicts')
  expect([pausedOf(status([], { operation: 'merge' })), pausedOf(status([]))]).toEqual(['merge', undefined])
})

test('a diff keeps only the area around changes and collapses the rest', () => {
  const before = Array.from({ length: 30 }, (_, i) => `line ${i}`)
  const after = before.map((l, i) => (i === 15 ? 'changed' : l))
  const view = diffView({ kind: 'text', original: before.join('\n'), modified: after.join('\n') })
  if (view.state !== 'text') throw new Error('should be a text diff')
  expect([view.added, view.removed]).toEqual([1, 1])
  expect(view.rows.map((r) => (r.kind === 'fold' ? `fold ${r.count}` : r.line.kind)).join('')).toBe(
    'fold 12   -+   fold 11',
  )
  expect(diffView({ kind: 'binary', tooLarge: false })).toEqual({ state: 'binary' })
  expect(diffView({ kind: 'binary', tooLarge: true })).toEqual({ state: 'large' })
})

test('adds change marks to the file list', () => {
  const s = status([
    change('README.md', 'unstaged'),
    change('src/app.ts', 'staged'),
    change('src/deep/new.ts', 'untracked', { status: 'U' }),
    change('src/clash.ts', 'unstaged', { conflict: ['resolved'] }),
    change('srcs/other.ts', 'unstaged', { status: 'D' }),
  ])
  expect([...marksIn(s, '')]).toEqual([
    ['README.md', 'M'],
    ['src', 'inside'],
    ['srcs', 'inside'],
  ])
  expect([...marksIn(s, 'src')]).toEqual([
    ['app.ts', 'M'],
    ['deep', 'inside'],
    ['clash.ts', 'conflict'],
  ])
})
