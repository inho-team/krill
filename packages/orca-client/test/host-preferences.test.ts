import { expect, test, vi } from 'vitest'
import { readHostPreferences, hostUpdate, orcaHostPreferences } from '../src/host-preferences.js'
import { UnexpectedOrcaResponse } from '../src/expect-shape.js'
import { callOrca, type OrcaConnection } from '../src/rpc.js'

vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const raw = {
  settings: {
    agentDefaultEnv: { a: 'private' },
    agentDefaultArgs: {},
    machineName: 'private',
    nativeChatIdleStopMinutes: 30,
    nativeChatAutoName: true,
    hostSettingWrites: ['nativeChatIdleStopMinutes', 'nestedWorkerMaxDepth'],
    nestedWorkerMaxDepth: 4,
    botsEnabled: false,
    prAutoRefresh: 'default',
    hostNotifications: { enabled: true, agentNeedsInput: false },
  },
  botsBlockedByTeam: true,
}

test('필요한 필드만 반환하고 팀 정책과 호스트가 보고한 쓰기 범위를 지킨다', () => {
  const result = readHostPreferences(raw)
  expect(result.values).toEqual({
    idleMinutes: 30,
    autoName: true,
    workerDepth: 4,
    bots: false,
    refreshReviews: 'default',
    notifications: true,
    needsInput: false,
  })
  expect(result.writable.sort()).toEqual(['idleMinutes', 'needsInput', 'notifications', 'refreshReviews'])
  expect(hostUpdate(result, { needsInput: true })).toEqual({ hostNotifications: { agentNeedsInput: true } })
  expect(hostUpdate(result, { idleMinutes: 0 })).toEqual({ nativeChatIdleStopMinutes: 0 })
  for (const patch of [
    { workerDepth: 5 },
    { autoName: false },
    { bots: true },
    { terminalBell: false },
    { idleMinutes: 17 },
    { idleMinutes: 15, needsInput: false },
  ])
    expect(() => hostUpdate(result, patch)).toThrow()
  expect(() => readHostPreferences({ settings: { prAutoRefresh: 'unknown' } })).toThrow(UnexpectedOrcaResponse)
})
test('저장 직전에 권한을 확인하고 응답에 생략된 설정을 다시 읽는다', async () => {
  const fn = vi.mocked(callOrca)
  fn.mockResolvedValueOnce(raw)
    .mockResolvedValueOnce({ settings: {} })
    .mockResolvedValueOnce({ settings: { ...raw.settings, nativeChatIdleStopMinutes: 15 } })
  const conn = {} as OrcaConnection
  const state = await orcaHostPreferences.patch(conn, { idleMinutes: 15 })
  expect(state.values.idleMinutes).toBe(15)
  expect(fn.mock.calls.map((c) => c.slice(1, 3))).toEqual([
    ['settings.get', undefined],
    ['settings.update', { nativeChatIdleStopMinutes: 15 }],
    ['settings.get', undefined],
  ])
})
test('공유와 승인 항목은 쓰기 목록에 있더라도 데스크톱에서만 바꾼다', () => {
  const settings = {
    artifactSharingEnabled: false,
    agentSkillSharingEnabled: false,
    orchestrationCoordinatorApprovalsEnabled: false,
    branchPrefix: 'none',
    branchPrefixCustom: '',
  }
  const s = readHostPreferences({ settings: { ...settings, hostSettingWrites: Object.keys(settings) } })
  expect(s.writable.sort()).toEqual(['branchPrefix', 'customPrefix'])
  expect(hostUpdate(s, { customPrefix: 'feature' })).toEqual({ branchPrefixCustom: 'feature' })
  expect(() => hostUpdate(s, { customPrefix: 'foo..bar' })).toThrow()
  expect(() => hostUpdate(s, { coordinatorApprovals: true })).toThrow()
})
