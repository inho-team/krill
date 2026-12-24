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
