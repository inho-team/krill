import { AgentId } from './agent.js'
import { ColorFields, defaultTerminalColors } from './terminal-colors.js'
import { DEFAULT_PREFERENCES, PreferenceFields } from './preferences.js'
import { DEFAULT_SKIN, SKINS, storedSkin } from './skins.js'
import * as z from 'zod'

/** 사용자가 직접 고르는 강조색 4개. 고르지 않으면(`skin`) 기본 강조색을 쓴다. */
export const ACCENTS = ['#E8B86B', '#F07454', '#8FB4FF', '#7FD1A0'] as const
export type Accent = (typeof ACCENTS)[number]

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
  accent: z.enum(['skin', ...ACCENTS]),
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

/** Pitter 설정(서버에 저장해 로컬 화면과 폰이 함께 쓴다). 언어는 기기마다 따로 둔다. */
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
  accent: 'skin',
  terminalFont: 'system',
  terminalSize: 14,
  cursorStyle: 'block',
  cursorBlink: true,
  terminalWordSeparator: defaultWordSeparator,
  scrollback: 5000,
  notify: { needsYou: true, workDone: true, inbox: true, pushPr: false, bell: false, dnd: false },
  usage: { alert80: true, handoff: true, stopAt50: false },
}

/** 설정 일부 바꾸기. 묶음(notify·usage)도 일부만 보낼 수 있다. */
export const SettingsPatch = z
  .object({ ...Fields, notify: Notify.partial().strict(), usage: Usage.partial().strict() })
  .partial()
  .strict()
export type SettingsPatch = z.infer<typeof SettingsPatch>

/** 저장된 값(옛 형식일 수 있음)이나 PATCH를 base에 합친다. 틀리거나 모르는 값은 버린다. */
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

/** 저장된 설정을 읽는다. 옛 형식이어도 기본값과 합친다. */
export function readStoredSettings(stored: unknown): PitterSettings {
  if (stored && typeof stored === 'object' && 'skin' in stored)
    return mergeSettings(DEFAULT_SETTINGS, { ...stored, skin: storedSkin(stored.skin) })
  const old = stored && typeof stored === 'object' && !('skin' in stored) ? (stored as Record<string, unknown>) : null
  // 스킨이 없던 때에는 강조색을 고르지 않아도 기본값인 금색이 함께 저장됐다. 고른 금색과 구별할 수 없어 고르지 않은 것으로 본다.
  return mergeSettings(DEFAULT_SETTINGS, old?.accent === ACCENTS[0] ? { ...old, accent: 'skin' } : stored)
}

/** 엔진 사용량 한 창. resetText는 orca가 만든 사람용 문구(예: `Thu 8:00 AM`). */
export type UsageWindow = {
  kind: 'session' | 'weekly' | 'monthly'
  usedPercent: number
  resetsAt?: number
  resetText?: string
}

/** 한 기기에서 로그인한 엔진의 사용량. 계정 이메일 같은 개인 정보는 싣지 않는다. */
export type EngineUsage = {
  engine: 'claude' | 'codex' | 'antigravity' | 'gemini'
  status: 'ok' | 'unavailable' | 'error'
  plan?: string
  error?: string
  windows: UsageWindow[]
  updatedAt?: number
}

export type HostUsage = { hostId: string; engines: EngineUsage[] }
