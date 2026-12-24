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
