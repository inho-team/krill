import { HostPreferenceChange } from '@pitter/protocol'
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

test('for MiniMax, edits only the group and model the device exposes, one at a time, and does not return the cookie', () => {
  const state = readHostPreferences({
    settings: { minimaxGroupId: '12', minimaxUsageModels: 'general', minimaxCookie: 'private' },
  })
  expect(state.values).toEqual({ minimaxGroup: '12', minimaxModels: 'general' })
  expect(hostUpdate(state, { minimaxGroup: '' })).toEqual({ minimaxGroupId: '' })
  expect(hostUpdate(state, { minimaxModels: 'a,b' })).toEqual({ minimaxUsageModels: 'a,b' })
  expect(() => hostUpdate(state, { minimaxModels: 'a\nb' })).toThrow()
  expect(() => hostUpdate(readHostPreferences(raw), { minimaxGroup: '42' })).toThrow()
})

test('returns only the needed fields and respects team policy and the write scope the host reports', () => {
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
test('checks permission right before saving and rereads settings omitted from the response', async () => {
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
test('sharing and approval items are changed only on the desktop, even if they are in the write list', () => {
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

test('does not use the combined switch if there are split history deletion options', () => {
  const settings = {
    deleteChatHistoryWithWorkspace: false,
    hostSettingWrites: [
      'deleteChatHistoryWithWorkspace',
      'deleteOrcaChatsWithWorkspace',
      'deleteAgentTranscriptsWithWorkspace',
    ],
  }
  const legacy = readHostPreferences({ settings })
  expect(hostUpdate(legacy, { deleteCombined: true })).toEqual({ deleteChatHistoryWithWorkspace: true })
  const split = readHostPreferences({
    settings: { ...settings, deleteOrcaChatsWithWorkspace: false, deleteAgentTranscriptsWithWorkspace: true },
  })
  expect(split.values).toEqual({ deleteChats: false, deleteTranscripts: true })
  expect(() => hostUpdate(split, { deleteCombined: true })).toThrow()
  expect(hostUpdate(split, { deleteChats: true })).toEqual({ deleteOrcaChatsWithWorkspace: true })
  expect(hostUpdate(split, { deleteTranscripts: false })).toEqual({ deleteAgentTranscriptsWithWorkspace: false })
})
test('does not send external worktree paths and per-item visibility rules, and edits only the default display mode', () => {
  const state = readHostPreferences({
    settings: {
      worktreeVisibilityDefaults: { external: 'hide', customSources: [{ rootPath: 'private' }] },
      nativeChatResumeWorkOnRestart: true,
    },
  })
  expect(state.values).toEqual({ externalTrees: 'hide', resumeChats: true })
  expect(hostUpdate(state, { externalTrees: 'show' })).toEqual({ worktreeVisibilityDefaults: { external: 'show' } })
  expect(hostUpdate(state, { resumeChats: false })).toEqual({ nativeChatResumeWorkOnRestart: false })
})
test('neither reads nor changes settings that only affect the Orca screen', () => {
  const settings = {
    nativeChatCiResultLines: true,
    compactWorktreeCards: false,
    worktreeCardDetailsRow: true,
    experimentalNewWorktreeCardStyle: true,
    experimentalWorktreeCardV2: true,
    visibleTaskProviders: ['github', 'jira'],
    defaultTaskSource: 'github',
    defaultTaskViewPreset: 'all',
  }
  const state = readHostPreferences({ settings: { ...settings, hostSettingWrites: Object.keys(settings) } })
  expect(state).toEqual({ values: {}, writable: [] })
  for (const key of [
    'showCiResults',
    'compactCards',
    'cardDetails',
    'newCards',
    'cardsV2',
    'visibleProviders',
    'defaultTasks',
    'taskView',
  ])
    expect(HostPreferenceChange.safeParse({ [key]: true }).error?.issues).toContainEqual(
      expect.objectContaining({ code: 'unrecognized_keys', keys: [key] }),
    )
})
test('compares array settings with the value reread after saving', async () => {
  const settings = {
    nativeChatInheritShellEnvironment: false,
    nativeChatShellEnvironmentVariables: ['ONE', 'TWO'],
    hostSettingWrites: ['nativeChatShellEnvironmentVariables'],
  }
  const patch = (saved: string[]) => {
    vi.mocked(callOrca)
      .mockResolvedValueOnce({ settings })
      .mockResolvedValueOnce({ settings: {} })
      .mockResolvedValueOnce({ settings: { ...settings, nativeChatShellEnvironmentVariables: saved } })
    return orcaHostPreferences.patch({} as OrcaConnection, { shellNames: ['ONE'] })
  }
  expect((await patch(['ONE'])).values.shellNames).toEqual(['ONE'])
  await expect(patch(['ONE', 'TWO'])).rejects.toThrow('confirm')
})
test("the device's custom themes can be read, and only built-in themes can be set", () => {
  const settings = {
    terminalThemeDark: 'Plugin Theme',
    terminalThemeLight: 'One Light',
    hostSettingWrites: ['terminalThemeDark'],
  }
  const state = readHostPreferences({ settings })
  expect(state.values.darkPalette).toBe('Plugin Theme')
  expect(hostUpdate(state, { darkPalette: 'Nord' })).toEqual({ terminalThemeDark: 'Nord' })
  expect(() => hostUpdate(state, { darkPalette: 'unknown' })).toThrow()
  expect(() => hostUpdate(state, { lightPalette: 'Nord' })).toThrow()
})

test('chat passes only the names of login shell variables, and does not change the list while everything is inherited', () => {
  const settings = {
    nativeChatInheritShellEnvironment: false,
    nativeChatShellEnvironmentVariables: ['MY_VAR', 'MY_VAR', 'KEY=value', 'not valid'],
    hostSettingWrites: ['nativeChatInheritShellEnvironment', 'nativeChatShellEnvironmentVariables'],
  }
  const state = readHostPreferences({ settings })
  expect(state.values).toEqual({ inheritShell: false, shellNames: ['MY_VAR'] })
  expect(hostUpdate(state, { shellNames: ['MY_VAR', 'NEXT'] })).toEqual({
    nativeChatShellEnvironmentVariables: ['MY_VAR', 'NEXT'],
  })
  expect(hostUpdate(state, { shellNames: [] })).toEqual({ nativeChatShellEnvironmentVariables: [] })
  expect(hostUpdate(state, { inheritShell: true })).toEqual({ nativeChatInheritShellEnvironment: true })
  for (const names of [
    ['ONE', 'TWO'],
    ['MY_VAR', 'MY_VAR'],
    ['MY_VAR', 'X=y'],
    ['MY_VAR', '2INVALID'],
  ])
    expect(() => hostUpdate(state, { shellNames: names })).toThrow()
  const all = readHostPreferences({ settings: { ...settings, nativeChatInheritShellEnvironment: true } })
  expect(() => hostUpdate(all, { shellNames: [] })).toThrow()
  const legacy = readHostPreferences({ settings: { ...settings, nativeChatShellEnvironmentVariables: undefined } })
  expect(() => hostUpdate(legacy, { inheritShell: false })).toThrow()
})

test('changes PR bot authors one at a time and keeps other names added at the same time', async () => {
  const fn = vi.mocked(callOrca).mockReset()
  const conn = {} as OrcaConnection
  const result = (names: string[]) => ({ settings: { prBotAuthorOverrides: names } })
  fn.mockResolvedValueOnce(result(['B', ' b ']))
    .mockResolvedValueOnce({ settings: {} })
    .mockResolvedValueOnce(result(['b', 'a', 'c']))
  const state = await orcaHostPreferences.patch(conn, { reviewBots: { author: ' A ', isBot: true } })
  expect(state.values.reviewBots).toEqual(['a', 'b', 'c'])
  expect(fn.mock.calls.map((c) => c.slice(1, 3))).toEqual([
    ['settings.get', undefined],
    ['settings.updatePRBotAuthorOverride', { author: 'a', isBot: true }],
    ['settings.get', undefined],
  ])
  fn.mockResolvedValueOnce(result(['a', 'b']))
    .mockResolvedValueOnce({ settings: {} })
    .mockResolvedValueOnce(result(['b']))
  expect(
    (await orcaHostPreferences.patch(conn, { reviewBots: { author: 'a', isBot: false } })).values.reviewBots,
  ).toEqual(['b'])
})
test('does not write when the PR bot list is missing or full, and detects a change that was not applied', async () => {
  const fn = vi.mocked(callOrca).mockReset()
  const conn = {} as OrcaConnection
  const add = () => orcaHostPreferences.patch(conn, { reviewBots: { author: 'a', isBot: true } })
  fn.mockResolvedValueOnce(raw)
  await expect(add()).rejects.toThrow()
  fn.mockResolvedValueOnce({ settings: { prBotAuthorOverrides: Array.from({ length: 500 }, (_, i) => String(i)) } })
  await expect(add()).rejects.toThrow('500')
  expect(fn.mock.calls.map((c) => c[1])).toEqual(['settings.get', 'settings.get'])
  const empty = { settings: { prBotAuthorOverrides: [] } }
  fn.mockResolvedValueOnce(empty).mockResolvedValueOnce(empty).mockResolvedValueOnce(empty)
  await expect(add()).rejects.toThrow('confirm')
})
