import { AgentId } from './agent.js'
import { ColorFields, defaultTerminalColors } from './terminal-colors.js'
import { DEFAULT_PREFERENCES, PreferenceFields } from './preferences.js'
import { DEFAULT_SKIN, SKINS, storedSkin } from './skins.js'
import * as z from 'zod'

const Notify = z.object({
  needsYou: z.boolean(),
  workDone: z.boolean(),
  inbox: z.boolean(),
  pushPr: z.boolean(),
  bell: z.boolean(),
  dnd: z.boolean(),
})
const Usage = z.object({ alert80: z.boolean(), handoff: z.boolean(), stopAt50: z.boolean() })

export const defaultWordSeparator = ' ()[]{}\',"\x60'
const emulatorTarget = z
  .object({
    id: z.string().min(1).max(512),
    name: z.string().min(1).max(512),
    platform: z.enum(['ios', 'android']),
    avd: z.boolean(),
  })
  .strict()
export type EmulatorTarget = z.infer<typeof emulatorTarget>
const emulatorPreferences = z
  .object({
    enabled: z.boolean(),
    mode: z.enum(['last-used', 'ask', 'specific']),
    fixed: emulatorTarget.nullable(),
    recent: z.array(emulatorTarget.extend({ lastUsedAt: z.iso.datetime() })).max(20),
  })
  .partial()
  .strict()
export type EmulatorPreferences = z.infer<typeof emulatorPreferences>
const emulators = z.record(
  z
    .string()
    .min(1)
    .max(256)
    .refine((k) => !['constructor', 'prototype', '__proto__'].includes(k)),
  emulatorPreferences,
)
const menuIds = z.array(z.string().min(1).max(512)).max(128)
export const NewTabMenuLayout = z.strictObject({ order: menuIds, hidden: menuIds })
export type NewTabMenuLayout = z.infer<typeof NewTabMenuLayout>
const Fields = {
  ...ColorFields,
  ...PreferenceFields,
  chatSendShortcut: z.enum(['enter', 'mod-enter', 'shift-enter']),
  chatQueueFollowUps: z.boolean(),
  theme: z.enum(['dark', 'light', 'system']),
  leftSidebarAppearanceMode: z.enum(['default', 'tinted', 'match-terminal']),
  leftSidebarTintColor: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  leftSidebarTintOpacity: z.number().min(0).max(0.35),
  ctrlTabOrderMode: z.enum(['mru', 'sequential']),
  showTitlebarAppName: z.boolean(),
  reduceVisualEffects: z.boolean(),
  checkAgentCliUpdates: z.boolean(),
  terminalShortcutPolicy: z.enum(['pitter-first', 'terminal-first']),
  agentDefaultSurface: z.enum(['chat', 'terminal']),
  nativeChatProviders: z.record(
    AgentId.refine((id) => !['constructor', 'prototype'].includes(id)),
    z.boolean(),
  ),
  emulatorByHost: emulators,
  newTabMenuLayout: NewTabMenuLayout,
  appRailAutoHide: z.boolean(),
  skin: z.enum(SKINS),
  cursorStyle: z.enum(['block', 'bar', 'underline']),
  cursorBlink: z.boolean(),
  scrollback: z.number().int().min(1000).max(50000),
  terminalWordSeparator: z
    .string()
    .min(1)
    .max(256)
    .refine((s) => !/[\r\n\0]/.test(s)),
  terminalFont: z.enum(['system', 'jetbrains', 'd2coding', 'Menlo', 'Consolas', 'monospace']),
  terminalSize: z.number().int().min(8).max(32),
}

/** Pitter settings (saved on the server and shared by the local screen and the phone). The language is kept per device. */
export const PitterSettings = z.object({ ...Fields, notify: Notify, usage: Usage })
export type PitterSettings = z.infer<typeof PitterSettings>

export const DEFAULT_SETTINGS: PitterSettings = {
  ...defaultTerminalColors,
  ...DEFAULT_PREFERENCES,
  chatSendShortcut: 'enter',
  chatQueueFollowUps: true,
  theme: 'dark',
  leftSidebarAppearanceMode: 'default',
  leftSidebarTintColor: '#18181b',
  leftSidebarTintOpacity: 0.08,
  ctrlTabOrderMode: 'mru',
  showTitlebarAppName: true,
  reduceVisualEffects: false,
  checkAgentCliUpdates: true,
  terminalShortcutPolicy: 'pitter-first',
  agentDefaultSurface: 'chat',
  nativeChatProviders: {},
  emulatorByHost: {},
  newTabMenuLayout: { order: [], hidden: [] },
  appRailAutoHide: false,
  skin: DEFAULT_SKIN,
  terminalFont: 'system',
  terminalSize: 14,
  cursorStyle: 'block',
  cursorBlink: true,
  terminalWordSeparator: defaultWordSeparator,
  scrollback: 5000,
  notify: { needsYou: true, workDone: true, inbox: true, pushPr: false, bell: false, dnd: false },
  usage: { alert80: true, handoff: true, stopAt50: false },
}

/** Changes part of the settings. Groups (notify, usage) can be sent partially too. */
export const SettingsPatch = z
  .object({ ...Fields, notify: Notify.partial().strict(), usage: Usage.partial().strict() })
  .partial()
  .strict()
export type SettingsPatch = z.infer<typeof SettingsPatch>

/** Merges a stored value (possibly in an old format) or a PATCH into base. Wrong or unknown values are dropped. */
export function mergeSettings(base: PitterSettings, input: unknown): PitterSettings {
  if (!input || typeof input !== 'object') return base
  const src = { ...(input as Record<string, unknown>) }
  if (!('nativeChatPromptSuggestions' in src)) src.nativeChatPromptSuggestions = src.promptSuggestions
  if (!('nativeChatMarkNewMessages' in src)) src.nativeChatMarkNewMessages = src.markNewMessages
  const next = { ...base }
  for (const [key, schema] of Object.entries(Fields)) {
    if (key === 'emulatorByHost') {
      const updates = emulators.safeParse(src[key])
      if (updates.success) {
        next.emulatorByHost = { ...base.emulatorByHost }
        for (const [id, fields] of Object.entries(updates.data))
          next.emulatorByHost[id] = { ...base.emulatorByHost[id], ...fields }
      }
      continue
    }
    const result = schema.safeParse(src[key])
    if (result.success) Object.assign(next, { [key]: result.data })
  }
  const group = <T extends Record<string, boolean>>(value: unknown, fallback: T): T => {
    if (!value || typeof value !== 'object') return fallback
    const out = { ...fallback }
    for (const k of Object.keys(fallback) as (keyof T)[]) {
      const v = (value as Record<string, unknown>)[k as string]
      if (typeof v === 'boolean') out[k] = v as T[keyof T]
    }
    return out
  }
  return {
    ...next,
    notify: group(src.notify, base.notify),
    usage: group(src.usage, base.usage),
  }
}

/** Reads the saved settings. Old formats are merged with the defaults, and an accent color chosen separately from the skin is dropped. */
export function readStoredSettings(stored: unknown): PitterSettings {
  if (!stored || typeof stored !== 'object') return DEFAULT_SETTINGS
  return mergeSettings(DEFAULT_SETTINGS, { ...stored, skin: storedSkin('skin' in stored ? stored.skin : undefined) })
}

/** One window of engine usage. resetText is human-readable text made by orca (for example `Thu 8:00 AM`). */
export type UsageWindow = {
  kind: 'session' | 'weekly' | 'monthly'
  usedPercent: number
  resetsAt?: number
  resetText?: string
}

/** Usage of the engines logged in on one device. Personal information such as the account email is not carried. */
export type EngineUsage = {
  engine: 'claude' | 'codex' | 'antigravity' | 'gemini'
  status: 'ok' | 'unavailable' | 'error'
  plan?: string
  error?: string
  windows: UsageWindow[]
  updatedAt?: number
}

export type HostUsage = { hostId: string; engines: EngineUsage[] }
