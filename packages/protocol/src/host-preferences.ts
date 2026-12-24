import * as z from 'zod'

// 기기가 보내는 값만 표시한다. 없는 필드를 클라이언트 기본값으로 채우지 않는다.
const flag = z.boolean()
export const HostPreferences = z
  .object({
    shareArtifacts: flag,
    shareSkills: flag,
    coordinatorApprovals: flag,
    switchAccounts: flag,
    shareHistory: flag,
    antigravityNaming: flag,
    customPrefix: z.string(),
    agentSurface: z.enum(['chat', 'terminal']),
    agentStatus: flag,
    subagentNavigation: flag,
    autoName: flag,
    autoContinue: flag,
    idleMinutes: z.number().nonnegative(),
    idleCompaction: flag,
    backgroundCompaction: flag,
    claudeArtifacts: flag,
    queueMessages: flag,
    showCiResults: flag,
    botFollowUps: z.enum(['queue', 'steer']),
    nestedWorkspaces: flag,
    refreshBase: flag,
    branchPrefix: z.enum(['git-username', 'none', 'custom']),
    compactCards: flag,
    cardDetails: flag,
    newCards: flag,
    cardsV2: flag,
    refreshReviews: z.enum(['default', 'reduced', 'minimal', 'off']),
    defaultTasks: z.enum(['github', 'gitlab', 'linear', 'jira']),
    taskView: z.enum(['issues', 'my-issues', 'prs', 'my-prs', 'review', 'all']),
    antigravityUpdates: flag,
    notifications: flag,
    workComplete: flag,
    needsInput: flag,
    terminalBell: flag,
    separateLightTheme: flag,
    slackQuestions: flag,
    workerDepth: z.number().int().positive(),
    releaseWorkers: flag,
    workspaceHistory: flag,
    bots: flag,
  })
  .partial()
export type HostPreferences = z.infer<typeof HostPreferences>
export type HostPreference = keyof HostPreferences
export const hostPreferenceKeys = Object.keys(HostPreferences.shape) as HostPreference[]
export const HostPreferenceChange = HostPreferences.strict().refine(
  (v) => Object.keys(v).length === 1 && Object.values(v)[0] !== undefined,
)
export type HostPreferenceState = { values: HostPreferences; writable: HostPreference[] }
