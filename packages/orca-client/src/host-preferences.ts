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

// Device names, profiles, command arguments and environment variable values are not sent to the screen or the API.
// host is a key in hostSettingWrites; direct is a settings.update field exposed separately.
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
  inheritShell: ['nativeChatInheritShellEnvironment', 'host'],
  shellNames: ['nativeChatShellEnvironmentVariables', 'host'],
  botFollowUps: ['botFollowUps', 'direct'],
  nestedWorkspaces: ['nestWorkspaces', 'host'],
  refreshBase: ['refreshLocalBaseRefOnWorktreeCreate', 'host'],
  branchPrefix: ['branchPrefix', 'host'],
  reviewBots: ['prBotAuthorOverrides', 'direct'],
  refreshReviews: ['prAutoRefresh', 'direct'],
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
    // On a device with split settings, using the old combined switch changes both values.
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
  if (!state.writable.includes(key)) throw new Error('This setting cannot be changed on this device.')
  if (key === 'reviewBots') throw new Error('Change bot authors with the individual command.')
  const [name, scope] = fields[key]
  const value = patch[key]
  if (key === 'shellNames') {
    if (state.values.inheritShell !== false) throw new Error('Turn off inheriting the whole shell environment first.')
    const before = state.values.shellNames ?? []
    const after = patch.shellNames!
    // If another screen edited the list right before saving, existing entries are not overwritten all at once.
    const changed = before.filter((n) => !after.includes(n)).length + after.filter((n) => !before.includes(n)).length
    if (changed !== 1) throw new Error('Reload the environment variable list.')
  }
  if ((key === 'darkPalette' || key === 'lightPalette') && !terminalPaletteNames.some((name) => name === value))
    throw new Error('Choose a built-in terminal theme.')
  if (key === 'externalTrees') return { worktreeVisibilityDefaults: { external: value } }
  validateTextValue(state, patch, key)
  return scope === 'notification' ? { hostNotifications: { [name]: value } } : { [name]: value }
}
function validateTextValue(state: HostPreferenceState, patch: HostPreferenceChange, key: HostPreference) {
  const value = patch[key]
  if (
    (key === 'minimaxModels' || key === 'minimaxGroup') &&
    typeof value === 'string' &&
    (value.length > (key === 'minimaxGroup' ? 128 : 4096) || /[\r\n]/.test(value))
  )
    throw new Error('Check the length and line breaks of the MiniMax settings.')
  if (key === 'idleMinutes' && ![0, 15, 30, 60, 120, 240, 480, 1440].includes(Number(value)))
    throw new Error('Unsupported idle time.')
  if (
    key === 'customPrefix' &&
    typeof value === 'string' &&
    (value.length > 128 || /[\s~^:?*[\\]|\.\.|@\{/.test(value))
  )
    throw new Error('This value cannot be used as a branch prefix.')
  if (key === 'branchPrefix' && value === 'custom' && !state.writable.includes('customPrefix'))
    throw new Error('The device does not support custom prefixes.')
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
        throw new Error('Bot authors cannot be changed on this device.')
      if (names.includes(author) === isBot) return current
      if (isBot && names.length >= 500) throw new Error('You can add up to 500 bot authors.')
      await callOrca(conn, 'settings.updatePRBotAuthorOverride', reviewBots, response, visibilityOptions)
      const next = await get(conn)
      if (next.values.reviewBots?.includes(author) !== isBot)
        throw new Error('Could not confirm the bot author change.')
      return next
    }
    const params = hostUpdate(current, change)
    await callOrca(conn, 'settings.update', params, response, visibilityOptions)
    // The update response leaves out some fields. The applied values are read again after saving.
    const next = await get(conn)
    const key = Object.keys(change)[0] as HostPreference
    if (JSON.stringify(next.values[key]) !== JSON.stringify(change[key]))
      throw new Error('Could not confirm the change on the device.')
    return next
  },
}
