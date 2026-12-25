import { expect, test } from 'vitest'
import { ProjectChange } from '@pitter/protocol'
import { projectRows } from '../src/project-preferences.js'

test('숨긴 프로젝트와 모호한 ID를 제외하고 훅 명령을 전달하지 않는다', () => {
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
test('프로젝트 설정은 허용된 키 하나만 받는다', () => {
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

test('기기 로컬 프로젝트에만 포맷터를 표시하고 명령과 대상 패턴을 한 번에 검사한다', () => {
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
test('로컬 프로젝트만 공유 경로를 편집하며 손상된 경로는 덮어쓰지 않는다', () => {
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
test('프로젝트 사전에서 중복과 범위 초과를 거부하고 기존 형식이 다르면 편집하지 않는다', () => {
  const p = { id: 'a', displayName: 'demo', badgeColor: '#abcdef' }
  const entry = { term: 'Pitter', heardAs: '피터' }
  const valid = (dictationTerms: unknown[]) =>
    ProjectChange.safeParse({ id: 'a', previousTerms: [], updates: { dictationTerms } }).success
  expect(valid([entry, { term: 'Pitter' }])).toBe(true)
  expect(valid([entry, entry])).toBe(false)
  expect(valid([{ term: 'x'.repeat(101) }])).toBe(false)
  expect(valid(Array.from({ length: 501 }, (_, i) => ({ term: String(i) })))).toBe(false)
  expect(projectRows([p])[0]?.values.dictationTerms).toEqual([])
  expect(projectRows([{ ...p, dictationTerms: [{ ...entry, hint: true }] }])[0]?.values.dictationTerms).toBeUndefined()
})
test('프로젝트 아이콘에는 두 글자까지 허용하고 주소, SVG, 알 수 없는 도형은 거부한다', () => {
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
