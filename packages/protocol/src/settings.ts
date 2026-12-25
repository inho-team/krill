import * as z from 'zod'

/** 강조색 4개(시안 4.9절 General). 첫 값이 기본. */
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

const Fields = {
  chatSendShortcut: z.enum(['enter', 'mod-enter', 'shift-enter']),
  chatQueueFollowUps: z.boolean(),
  promptSuggestions: z.boolean(),
  markNewMessages: z.boolean(),
  theme: z.enum(['dark', 'light', 'system']),
  accent: z.enum(ACCENTS),
  terminalLinkClickBehavior: z.enum(['actions', 'open', 'none']),
  terminalFont: z.enum(['system', 'jetbrains', 'd2coding']),
  terminalSize: z.union([z.literal(12), z.literal(13), z.literal(14)]),
}

/** Pitter 설정(서버에 저장해 로컬 화면과 폰이 함께 쓴다). 언어는 기기마다 따로 둔다. */
export const PitterSettings = z.object({ ...Fields, notify: Notify, usage: Usage })
export type PitterSettings = z.infer<typeof PitterSettings>

export const DEFAULT_SETTINGS: PitterSettings = {
  chatSendShortcut: 'enter',
  chatQueueFollowUps: true,
  promptSuggestions: true,
  markNewMessages: true,
  theme: 'dark',
  accent: ACCENTS[0],
  terminalLinkClickBehavior: 'actions',
  terminalFont: 'system',
  terminalSize: 14,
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
  const src = input as Record<string, unknown>
  const pick = <T>(schema: z.ZodType<T>, value: unknown, fallback: T): T => {
    const r = schema.safeParse(value)
    return r.success ? r.data : fallback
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
    chatSendShortcut: pick(Fields.chatSendShortcut, src.chatSendShortcut, base.chatSendShortcut),
    chatQueueFollowUps: pick(Fields.chatQueueFollowUps, src.chatQueueFollowUps, base.chatQueueFollowUps),
    promptSuggestions: pick(Fields.promptSuggestions, src.promptSuggestions, base.promptSuggestions),
    markNewMessages: pick(Fields.markNewMessages, src.markNewMessages, base.markNewMessages),
    theme: pick(Fields.theme, src.theme, base.theme),
    accent: pick(Fields.accent, src.accent, base.accent),
    terminalLinkClickBehavior: pick(
      Fields.terminalLinkClickBehavior,
      src.terminalLinkClickBehavior,
      base.terminalLinkClickBehavior,
    ),
    terminalFont: pick(Fields.terminalFont, src.terminalFont, base.terminalFont),
    terminalSize: pick(Fields.terminalSize, src.terminalSize, base.terminalSize),
    notify: group(src.notify, base.notify),
    usage: group(src.usage, base.usage),
  }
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
