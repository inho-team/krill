import type { ProjectTerms } from './project-preferences.js'
import * as z from 'zod'

/** 에이전트가 묻지 않고 해도 되는 범위. 좁은 것부터 넓은 것 순서다. */
export const PermissionMode = z.enum(['ask', 'accept-edits', 'auto', 'full-access'])
export type PermissionMode = z.infer<typeof PermissionMode>

/** 에이전트에게 그림으로 바로 줄 수 있는 형식인지. 나머지 그림은 파일로 준다. */
export const isInlineImage = (name: string) => /\.(gif|jpe?g|png|webp)$/i.test(name)

/** 첨부 한도(orca와 같다): 파일 하나 50MB, 한 번에 20개, 모두 합쳐 64MB. */
export const ATTACH_MAX_BYTES = 50 * 1024 * 1024
export const ATTACH_MAX_FILES = 20
export const ATTACH_MAX_TOTAL_BYTES = 64 * 1024 * 1024

/** 서버에 잠시 맡긴 파일의 id. 보내기 메시지에 싣는다. */
export const FileIds = z.array(z.string().uuid()).max(ATTACH_MAX_FILES)
export type HeldFile = { id: string }

/** 받아쓰기 모델 하나. */
export type SpeechModel = {
  id: string
  label: string
  /** cloud는 소리를 바깥 서비스로 보낸다. */
  where: 'device' | 'cloud'
  sizeBytes?: number
  recommended: boolean
  state: 'none' | 'downloading' | 'ready' | 'failed'
  unpacking?: true
  /** 내려받은 비율(0~1). */
  progress?: number
}
export const SpeechChange = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('mode'), mode: z.enum(['auto', 'hold', 'toggle']) }),
  z.strictObject({ op: z.literal('enabled'), enabled: z.boolean() }),
  z.strictObject({ op: z.literal('delete'), modelId: z.string().min(1).max(200), selected: z.boolean() }),
  z.strictObject({ op: z.literal('vocabulary'), worktreeId: z.string().min(1).max(4096).optional() }),
  z.strictObject({ op: z.literal('keyStatus') }),
  z.strictObject({
    op: z.literal('keySet'),
    apiKey: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .regex(/^[!-~]+$/),
    configured: z.boolean(),
  }),
  z.strictObject({ op: z.literal('keyClear') }),
])
export type SpeechChange = z.infer<typeof SpeechChange>
export type SpeechChangeResult = {
  terms?: ProjectTerms
  setup?: SpeechSetup
  key?: { configured: boolean; protection: 'sealed' | 'plaintext' | null }
}
export type SpeechSetup = {
  mode?: 'hold' | 'toggle' | 'auto'
  silence?: 30 | 60 | 120 | null
  removeFillerWords?: boolean
  enabled: boolean
  modelId?: string
  models: SpeechModel[]
}

const DictationId = z.string().uuid()
export const SpeechModelPick = z.object({ modelId: z.string().min(1).max(200) }).strict()
export const DictationStart = z.object({ id: DictationId, worktreeId: z.string().optional() }).strict()
export const DictationHandle = z.object({ id: DictationId }).strict()
/** 16kHz 모노 PCM16LE. 한 번에 5초(160,000바이트)까지다. */
export const DICTATION_RATE = 16_000
export const DictationChunk = z
  .object({
    id: DictationId,
    seq: z.number().int().nonnegative(),
    audio: z.string().min(1).max(213_336),
  })
  .strict()
/** text: 지금까지 들은 글(바뀌었을 때만). full: 더 받을 수 없으니 끝내야 한다. */
export type DictationHeard = { text?: string; full?: true }
