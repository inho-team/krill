import {
  HostPreferences,
  HostPreferenceChange,
  hostPreferenceKeys,
  type HostPreference,
  type HostPreferenceState,
} from '@pitter/protocol'
import * as z from 'zod'
import { expectShape } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

// 이름, 프로필, 명령 인수, 환경 변수는 화면과 API로 보내지 않는다.
// host는 hostSettingWrites에 있는 키, direct는 별도로 공개하는 settings.update 필드다.
const fields = {
  shareArtifacts: ['artifactSharingEnabled', 'desktop'],
  shareSkills: ['agentSkillSharingEnabled', 'desktop'],
  coordinatorApprovals: ['orchestrationCoordinatorApprovalsEnabled', 'desktop'],
  switchAccounts: ['automaticAccountSwitching', 'host'],
  shareHistory: ['codexShareHistoryAcrossAccounts', 'host'],
  antigravityNaming: ['antigravityChatNaming', 'host'],
  customPrefix: ['branchPrefixCustom', 'host'],
  agentSurface: ['agentDefaultSurface', 'host'],
  agentStatus: ['agentStatusHooksEnabled', 'direct'],
  subagentNavigation: ['claudeSubagentNavigationEnabled', 'direct'],
  autoName: ['nativeChatAutoName', 'host'],
  autoContinue: ['nativeChatAutoContinueAfterUsageLimit', 'host'],
  idleMinutes: ['nativeChatIdleStopMinutes', 'host'],
  idleCompaction: ['nativeChatIdleCompaction', 'host'],
  backgroundCompaction: ['nativeChatBackgroundCompaction', 'host'],
  claudeArtifacts: ['nativeChatClaudeArtifactTool', 'host'],
  queueMessages: ['nativeChatQueueFollowUps', 'direct'],
  showCiResults: ['nativeChatCiResultLines', 'direct'],
  botFollowUps: ['botFollowUps', 'direct'],
  nestedWorkspaces: ['nestWorkspaces', 'host'],
  refreshBase: ['refreshLocalBaseRefOnWorktreeCreate', 'host'],
  branchPrefix: ['branchPrefix', 'host'],
  compactCards: ['compactWorktreeCards', 'direct'],
  cardDetails: ['worktreeCardDetailsRow', 'direct'],
  newCards: ['experimentalNewWorktreeCardStyle', 'direct'],
  cardsV2: ['experimentalWorktreeCardV2', 'direct'],
  refreshReviews: ['prAutoRefresh', 'direct'],
  defaultTasks: ['defaultTaskSource', 'direct'],
  taskView: ['defaultTaskViewPreset', 'direct'],
  antigravityUpdates: ['antigravityServerAutoUpdateEnabled', 'host'],
  separateLightTheme: ['terminalUseSeparateLightTheme', 'host'],
  slackQuestions: ['experimentalSlackQuestionCards', 'host'],
  workerDepth: ['nestedWorkerMaxDepth', 'desktop'],
  releaseWorkers: ['orchestrationWorkerAutoReleaseEnabled', 'desktop'],
  workspaceHistory: ['terminalScopeHistoryByWorktree', 'desktop'],
  notifications: ['enabled', 'notification'],
  workComplete: ['agentTaskComplete', 'notification'],
  needsInput: ['agentNeedsInput', 'notification'],
  terminalBell: ['terminalBell', 'notification'],
  bots: ['botsEnabled', 'direct'],
} as const satisfies Record<HostPreference, readonly [string, 'direct' | 'host' | 'notification' | 'desktop']>
const response = z.object({ settings: z.record(z.string(), z.unknown()), botsBlockedByTeam: z.boolean().optional() })
const flags = z.object({
  hostSettingWrites: z.array(z.string()).optional(),
  hostNotifications: z.record(z.string(), z.unknown()).optional(),
})
export function readHostPreferences(raw: unknown): HostPreferenceState {
  const { settings, botsBlockedByTeam } = expectShape('settings.get', raw, response)
  const { hostSettingWrites, hostNotifications } = expectShape('settings.get', settings, flags)
  const writable: HostPreference[] = []
  const data: Record<string, unknown> = {}
  for (const key of hostPreferenceKeys) {
    const [name, scope] = fields[key]
    const value = scope === 'notification' ? hostNotifications?.[name] : settings[name]
    if (value === undefined) continue
    data[key] = value
    if (scope === 'desktop' || (key === 'bots' && botsBlockedByTeam)) continue
    if (scope === 'host' && !hostSettingWrites?.includes(name)) continue
    writable.push(key)
  }
  return { values: expectShape('settings.get', data, HostPreferences), writable }
}

export function hostUpdate(state: HostPreferenceState, change: HostPreferences) {
  const patch = HostPreferenceChange.parse(change)
  const key = Object.keys(patch)[0] as HostPreference
  if (!state.writable.includes(key)) throw new Error('이 기기에서 바꿀 수 없는 설정입니다.')
  const [name, scope] = fields[key]
  const value = patch[key]
  if (key === 'idleMinutes' && ![0, 15, 30, 60, 120, 240, 480, 1440].includes(Number(value)))
    throw new Error('지원하지 않는 유휴 시간입니다.')
  if (
    key === 'customPrefix' &&
    typeof value === 'string' &&
    (value.length > 128 || /[\s~^:?*[\\]|\.\.|@\{/.test(value))
  )
    throw new Error('브랜치 접두사에 사용할 수 없는 값입니다.')
  if (key === 'branchPrefix' && value === 'custom' && !state.writable.includes('customPrefix'))
    throw new Error('기기에서 사용자 지정 접두사를 지원하지 않습니다.')
  return scope === 'notification' ? { hostNotifications: { [name]: value } } : { [name]: value }
}

async function get(conn: OrcaConnection) {
  return readHostPreferences(await callOrca(conn, 'settings.get', undefined, response))
}
export const orcaHostPreferences = {
  get,
  async patch(conn: OrcaConnection, change: HostPreferences) {
    const params = hostUpdate(await get(conn), change)
    await callOrca(conn, 'settings.update', params, response)
    // update 응답은 일부 필드를 생략한다. 저장 후 실제 적용값을 다시 읽는다.
    const next = await get(conn)
    const key = Object.keys(change)[0] as HostPreference
    if (next.values[key] !== change[key]) throw new Error('기기에서 변경 결과를 확인하지 못했습니다.')
    return next
  },
}
