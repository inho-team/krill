import { visibilityOptions } from './visibility-options.js'
import {
  terminalPaletteNames,
  ShellVariableName,
  HostPreferences,
  HostPreferenceChange,
  hostPreferenceKeys,
  type HostPreference,
  type HostPreferenceState,
} from '@pitter/protocol'
import * as z from 'zod'
import { expectShape } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

// 기기 이름, 프로필, 명령 인수와 환경 변수의 값은 화면과 API로 보내지 않는다.
// host는 hostSettingWrites에 있는 키, direct는 별도로 공개하는 settings.update 필드다.
const fields = {
  shareArtifacts: ['artifactSharingEnabled', 'desktop'],
  shareSkills: ['agentSkillSharingEnabled', 'desktop'],
  coordinatorApprovals: ['orchestrationCoordinatorApprovalsEnabled', 'desktop'],
  switchAccounts: ['automaticAccountSwitching', 'host'],
  shareHistory: ['codexShareHistoryAcrossAccounts', 'host'],
  antigravityNaming: ['antigravityChatNaming', 'host'],
  workspaceDir: ['workspaceDir', 'host'],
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
  inheritShell: ['nativeChatInheritShellEnvironment', 'host'],
  shellNames: ['nativeChatShellEnvironmentVariables', 'host'],
  showCiResults: ['nativeChatCiResultLines', 'direct'],
  botFollowUps: ['botFollowUps', 'direct'],
  nestedWorkspaces: ['nestWorkspaces', 'host'],
  refreshBase: ['refreshLocalBaseRefOnWorktreeCreate', 'host'],
  branchPrefix: ['branchPrefix', 'host'],
  compactCards: ['compactWorktreeCards', 'direct'],
  cardDetails: ['worktreeCardDetailsRow', 'direct'],
  newCards: ['experimentalNewWorktreeCardStyle', 'direct'],
  cardsV2: ['experimentalWorktreeCardV2', 'direct'],
  reviewBots: ['prBotAuthorOverrides', 'direct'],
  refreshReviews: ['prAutoRefresh', 'direct'],
  visibleProviders: ['visibleTaskProviders', 'direct'],
  externalTrees: ['worktreeVisibilityDefaults.external', 'direct'],
  resumeChats: ['nativeChatResumeWorkOnRestart', 'direct'],
  deleteChats: ['deleteOrcaChatsWithWorkspace', 'host'],
  deleteTranscripts: ['deleteAgentTranscriptsWithWorkspace', 'host'],
  deleteCombined: ['deleteChatHistoryWithWorkspace', 'host'],
  googleSignIn: ['antigravityGoogleSignIn', 'host'],
  minimaxModels: ['minimaxUsageModels', 'direct'],
  minimaxGroup: ['minimaxGroupId', 'direct'],
  minimaxRegion: ['minimaxEndpoint', 'direct'],
  zcodeSite: ['zcodePlanSite', 'direct'],
  defaultTasks: ['defaultTaskSource', 'direct'],
  taskView: ['defaultTaskViewPreset', 'direct'],
  antigravityUpdates: ['antigravityServerAutoUpdateEnabled', 'host'],
  darkPalette: ['terminalThemeDark', 'host'],
  lightPalette: ['terminalThemeLight', 'host'],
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
  worktreeVisibilityDefaults: z.object({ external: z.unknown() }).optional(),
  hostSettingWrites: z.array(z.string()).optional(),
  hostNotifications: z.record(z.string(), z.unknown()).optional(),
})
export function readHostPreferences(raw: unknown): HostPreferenceState {
  const { settings, botsBlockedByTeam } = expectShape('settings.get', raw, response)
  const { hostSettingWrites, hostNotifications, worktreeVisibilityDefaults } = expectShape(
    'settings.get',
    settings,
    flags,
  )
  const writable: HostPreference[] = []
  const data: Record<string, unknown> = {}
  const hasSeparateDeletion =
    settings.deleteOrcaChatsWithWorkspace !== undefined || settings.deleteAgentTranscriptsWithWorkspace !== undefined
  for (const key of hostPreferenceKeys) {
    const [name, scope] = fields[key]
    // 분리된 설정이 있는 기기에서 이전 통합 스위치를 쓰면 두 값이 함께 바뀐다.
    if (key === 'deleteCombined' && hasSeparateDeletion) continue
    const value =
      key === 'externalTrees'
        ? worktreeVisibilityDefaults?.external
        : scope === 'notification'
          ? hostNotifications?.[name]
          : settings[name]
    if (value === undefined) continue
    if (key === 'reviewBots') {
      if (!Array.isArray(value)) continue
      data[key] = [
        ...new Set(
          value
            .slice(0, 500)
            .filter((x): x is string => typeof x === 'string' && x.length <= 255)
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean),
        ),
      ].sort()
    } else if (key === 'shellNames' && Array.isArray(value)) {
      data[key] = [...new Set(value.filter((name) => ShellVariableName.safeParse(name).success))]
    } else data[key] = value
    if (!canWrite(key)) continue
    writable.push(key)
  }
  function canWrite(key: HostPreference) {
    const [name, scope] = fields[key]
    if (key === 'inheritShell' && !Array.isArray(settings.nativeChatShellEnvironmentVariables)) return false
    if (scope === 'desktop' || (key === 'bots' && botsBlockedByTeam)) return false
    if (scope === 'host' && !hostSettingWrites?.includes(name)) return false
    return true
  }
  return { values: expectShape('settings.get', data, HostPreferences), writable }
}

export function hostUpdate(state: HostPreferenceState, change: HostPreferenceChange) {
  const patch = HostPreferenceChange.parse(change)
  const key = Object.keys(patch)[0] as HostPreference
  if (!state.writable.includes(key)) throw new Error('이 기기에서 바꿀 수 없는 설정입니다.')
  if (key === 'reviewBots') throw new Error('봇 작성자는 개별 명령으로 변경하세요.')
  const [name, scope] = fields[key]
  const value = patch[key]
  if (key === 'shellNames') {
    if (state.values.inheritShell !== false) throw new Error('먼저 셸 환경 전체 상속을 끄세요.')
    const before = state.values.shellNames ?? []
    const after = patch.shellNames!
    // 저장 직전에 다른 화면에서 목록을 수정한 경우 기존 항목을 한꺼번에 덮어쓰지 않는다.
    const changed = before.filter((n) => !after.includes(n)).length + after.filter((n) => !before.includes(n)).length
    if (changed !== 1) throw new Error('환경 변수 목록을 다시 불러오세요.')
  }
  if ((key === 'darkPalette' || key === 'lightPalette') && !terminalPaletteNames.some((name) => name === value))
    throw new Error('기본 제공 터미널 테마를 선택하세요.')
  if (key === 'externalTrees') return { worktreeVisibilityDefaults: { external: value } }
  validateHostValue(state, patch, key)
  return scope === 'notification' ? { hostNotifications: { [name]: value } } : { [name]: value }
}
function validateHostValue(state: HostPreferenceState, patch: HostPreferenceChange, key: HostPreference) {
  if (
    patch.visibleProviders &&
    state.values.defaultTasks &&
    !patch.visibleProviders.includes(state.values.defaultTasks)
  )
    throw new Error('기본 작업 제공자는 숨길 수 없습니다.')
  if (
    patch.defaultTasks &&
    state.values.visibleProviders &&
    !state.values.visibleProviders.includes(patch.defaultTasks)
  )
    throw new Error('표시 중인 작업 제공자만 선택할 수 있습니다.')
  validateTextValue(state, patch, key)
}
function validateTextValue(state: HostPreferenceState, patch: HostPreferenceChange, key: HostPreference) {
  const value = patch[key]
  if (
    (key === 'minimaxModels' || key === 'minimaxGroup') &&
    typeof value === 'string' &&
    (value.length > (key === 'minimaxGroup' ? 128 : 4096) || /[\r\n]/.test(value))
  )
    throw new Error('MiniMax 설정의 길이와 줄바꿈을 확인해 주세요.')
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
}

async function get(conn: OrcaConnection) {
  return readHostPreferences(await callOrca(conn, 'settings.get', undefined, response, visibilityOptions))
}
export const orcaHostPreferences = {
  get,
  async patch(conn: OrcaConnection, change: HostPreferenceChange) {
    const { reviewBots } = HostPreferenceChange.parse(change)
    const current = await get(conn)
    if (reviewBots) {
      const { author, isBot } = reviewBots
      const names = current.values.reviewBots
      if (!names || !current.writable.includes('reviewBots'))
        throw new Error('이 기기에서 봇 작성자를 변경할 수 없습니다.')
      if (names.includes(author) === isBot) return current
      if (isBot && names.length >= 500) throw new Error('봇 작성자는 500명까지 등록할 수 있습니다.')
      await callOrca(conn, 'settings.updatePRBotAuthorOverride', reviewBots, response, visibilityOptions)
      const next = await get(conn)
      if (next.values.reviewBots?.includes(author) !== isBot)
        throw new Error('봇 작성자 변경 결과를 확인하지 못했습니다.')
      return next
    }
    const params = hostUpdate(current, change)
    await callOrca(conn, 'settings.update', params, response, visibilityOptions)
    // update 응답은 일부 필드를 생략한다. 저장 후 실제 적용값을 다시 읽는다.
    const next = await get(conn)
    const key = Object.keys(change)[0] as HostPreference
    if (JSON.stringify(next.values[key]) !== JSON.stringify(change[key]))
      throw new Error('기기에서 변경 결과를 확인하지 못했습니다.')
    return next
  },
}
