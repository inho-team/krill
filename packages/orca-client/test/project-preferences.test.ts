import { expect, test } from 'vitest'
import { ProjectChange } from '@pitter/protocol'
import { projectRows } from '../src/project-preferences.js'

test('leaves out hidden projects and ambiguous IDs, and does not pass hook commands', () => {
  const p = {
    id: 'one',
    displayName: 'Example',
    badgeColor: '#abcdef',
    hookSettings: { scripts: { setup: 'private' }, setupAgentStartupPolicy: 'wait-for-setup' },
  }
  const rows = projectRows([p, { ...p, id: 'hidden', hiddenAt: 5 }, { ...p, id: 'dup' }, { ...p, id: 'dup' }])
  expect(rows).toHaveLength(1)
  expect(rows[0]?.values).toMatchObject({
    setupAgentStartupPolicy: 'wait-for-setup',
    forkSyncMode: 'ask',
    issueSourcePreference: 'auto',
  })
  expect(JSON.stringify(rows)).not.toContain('private')
})
test('project settings accept only one allowed key', () => {
  for (const updates of [
    { hookSettings: {} },
    { hiddenAt: 0 },
    { agentWorkspaceTrust: 'pre-trust' },
    { forkSyncMode: 'off', displayName: 'test' },
    { badgeColor: 'invalid' },
  ])
    expect(ProjectChange.safeParse({ id: 'one', updates }).success).toBe(false)
  expect(ProjectChange.safeParse({ id: 'one', updates: { externalWorktreeVisibility: null } }).success).toBe(true)
})

test('shows a formatter only for device-local projects, and checks the command and target patterns together', () => {
  const editorFormatter = { command: 'prettier --stdin-filepath "${file}"', include: ['**/*.ts', '.github/**/*.yml'] }
  const p = { id: 'a', displayName: 'a', badgeColor: '#112233', editorFormatter }
  const rows = projectRows([
    p,
    { ...p, id: 'b', connectionId: 'remote' },
    { ...p, id: 'c', editorFormatter: { command: 42 } },
  ])
  expect(rows[0]).toMatchObject({ formatterAvailable: true, values: { editorFormatter } })
  for (const row of rows.slice(1)) {
    expect(row.formatterAvailable).toBeUndefined()
    expect(row.values.editorFormatter).toBeUndefined()
  }
  const valid = (patch: object) =>
    ProjectChange.safeParse({ id: 'a', updates: { editorFormatter: { ...editorFormatter, ...patch } } }).success
  expect(valid({})).toBe(true)
  expect(valid({ command: '', include: [] })).toBe(true)
  for (const patch of [
    { command: 'tool --write x' },
    { command: 'tool "-w"' },
    { command: 'a'.repeat(4097) },
    { include: ['x'.repeat(513)] },
    { include: Array(33).fill('*.md') },
    { unsafe: true },
  ])
    expect(valid(patch)).toBe(false)
})
test('only local projects can edit shared paths, and corrupted paths are not overwritten', () => {
  const p = {
    id: 'a',
    displayName: 'demo',
    badgeColor: '#abcdef',
    worktreeBaseRef: 'refs/remotes/origin/main',
    symlinkPaths: ['.env'],
  }
  expect(projectRows([p])[0]?.values).toMatchObject({
    worktreeBaseRef: 'origin/main',
    worktreeBasePath: '',
    symlinkPaths: ['.env'],
  })
  for (const overrides of [{ connectionId: 'ssh' }, { kind: 'folder' }, { symlinkPaths: ['../x'] }]) {
    expect(projectRows([{ ...p, ...overrides }])[0]?.values.symlinkPaths).toBeUndefined()
  }
  const valid = (symlinkPaths: string[]) =>
    ProjectChange.safeParse({ id: 'a', previousLinks: [], updates: { symlinkPaths } }).success
  expect(valid(['.env', 'lib/config'])).toBe(true)
  for (const paths of [['/x'], ['../x'], ['a/.git/config'], ['a', 'A/x'], ['foo', 'foo'], ['a\\b']])
    expect(valid(paths)).toBe(false)
  expect(ProjectChange.safeParse({ id: 'a', updates: { symlinkPaths: [] } }).success).toBe(false)
})
test('rejects duplicates and out-of-range entries in the project dictionary, and does not edit if the existing format differs', () => {
  const p = { id: 'a', displayName: 'demo', badgeColor: '#abcdef' }
  const entry = { term: 'Pitter', heardAs: 'Peter' }
  const valid = (dictationTerms: unknown[]) =>
    ProjectChange.safeParse({ id: 'a', previousTerms: [], updates: { dictationTerms } }).success
  expect(valid([entry, { term: 'Pitter' }])).toBe(true)
  expect(valid([entry, entry])).toBe(false)
  expect(valid([{ term: 'x'.repeat(101) }])).toBe(false)
  expect(valid(Array.from({ length: 501 }, (_, i) => ({ term: String(i) })))).toBe(false)
  expect(projectRows([p])[0]?.values.dictationTerms).toEqual([])
  expect(projectRows([{ ...p, dictationTerms: [{ ...entry, hint: true }] }])[0]?.values.dictationTerms).toBeUndefined()
})
test('allows up to two characters in a project icon, and rejects addresses, SVGs and unknown shapes', () => {
  for (const repoIcon of [
    { type: 'letters', text: 'ABC' },
    { type: 'image', source: 'upload', src: 'data:image/svg+xml;base64,AA==' },
    { type: 'image', source: 'github', src: 'https://github.com/x.png' },
    { type: 'lucide', name: 'Unknown' },
  ])
    expect(ProjectChange.safeParse({ id: 'p', updates: { repoIcon } }).success).toBe(false)
  for (const repoIcon of [
    null,
    { type: 'letters', text: '가2' },
    { type: 'emoji', emoji: '🚀' },
    { type: 'lucide', name: 'Rocket' },
  ])
    expect(ProjectChange.safeParse({ id: 'p', updates: { repoIcon } }).success).toBe(true)
})
