import { WorkspacePath } from './project-preferences.js'
import * as z from 'zod'

// Shows only values sent by the device. Missing fields are not filled with client defaults.
const flag = z.boolean()
export const ShellVariableName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
export const HostPreferences = z
  .object({
    shareArtifacts: flag,
    shareSkills: flag,
    coordinatorApprovals: flag,
    switchAccounts: flag,
    shareHistory: flag,
    antigravityNaming: flag,
    workspaceDir: WorkspacePath,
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
    inheritShell: flag,
    shellNames: z.array(ShellVariableName).refine((names) => new Set(names).size === names.length),
    botFollowUps: z.enum(['queue', 'steer']),
    nestedWorkspaces: flag,
    refreshBase: flag,
    branchPrefix: z.enum(['git-username', 'none', 'custom']),
    reviewBots: z.array(z.string().min(1).max(255)).max(500),
    refreshReviews: z.enum(['default', 'reduced', 'minimal', 'off']),
    externalTrees: z.enum(['hide', 'show']),
    resumeChats: flag,
    deleteChats: flag,
    deleteTranscripts: flag,
    deleteCombined: flag,
    googleSignIn: z.enum(['auto', 'agy', 'orca']),
    minimaxModels: z.string(),
    minimaxGroup: z.string(),
    minimaxRegion: z.enum(['overseas', 'cn']),
    zcodeSite: z.enum(['zai', 'bigmodel']),
    antigravityUpdates: flag,
    notifications: flag,
    workComplete: flag,
    needsInput: flag,
    terminalBell: flag,
    darkPalette: z.string().max(256),
    lightPalette: z.string().max(256),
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
export const HostPreferenceChange = HostPreferences.extend({
  reviewBots: z
    .strictObject({
      author: z.string().max(255).trim().min(1).toLowerCase().max(255),
      isBot: z.boolean(),
    })
    .refine(({ author, isBot }) => !isBot || !/\s/.test(author))
    .optional(),
})
  .strict()
  .refine((v) => Object.keys(v).length === 1 && Object.values(v)[0] !== undefined)
export type HostPreferenceChange = z.infer<typeof HostPreferenceChange>
export type HostPreferenceState = { values: HostPreferences; writable: HostPreference[] }
