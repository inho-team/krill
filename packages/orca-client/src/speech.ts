import {
  DICTATION_RATE,
  type DictationHeard,
  type SpeechModel,
  type SpeechChange,
  type SpeechChangeResult,
  type SpeechSetup,
} from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { callOrca, type CallOptions, type OrcaConnection } from './rpc.js'

// orca 받아쓰기(speech.*). 소리를 글로 바꾸는 일은 그 기기의 orca가 한다.

const STATES = {
  'not-downloaded': 'none',
  downloading: 'downloading',
  extracting: 'downloading',
  ready: 'ready',
  error: 'failed',
} as const

const Setup = z.object({
  enabled: z.boolean(),
  dictationMode: z.enum(['toggle', 'hold']).optional(),
  dictationHoldToRecord: z.boolean().optional(),
  stopAfterSilenceSeconds: z.union([z.literal(30), z.literal(60), z.literal(120)]).nullish(),
  removeFillerWords: z.boolean().optional(),
  selectedModelId: z.string(),
  models: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      provider: z.enum(['local', 'openai']),
      sizeBytes: z.number().nullish(),
      recommended: z.boolean().optional(),
      status: z.enum(['not-downloaded', 'downloading', 'extracting', 'ready', 'error']),
      progress: z.number().nullish(),
    }),
  ),
})

function mapSetup(r: z.infer<typeof Setup>): SpeechSetup {
  return {
    ...(r.dictationMode
      ? { mode: r.dictationMode === 'hold' ? 'hold' : r.dictationHoldToRecord === false ? 'toggle' : 'auto' }
      : {}),
    ...(r.stopAfterSilenceSeconds !== undefined ? { silence: r.stopAfterSilenceSeconds } : {}),
    ...(r.removeFillerWords !== undefined ? { removeFillerWords: r.removeFillerWords } : {}),
    enabled: r.enabled,
    ...(r.selectedModelId ? { modelId: r.selectedModelId } : {}),
    models: r.models.map((m): SpeechModel => ({
      id: m.id,
      label: m.label,
      where: m.provider === 'local' ? 'device' : 'cloud',
      ...(m.sizeBytes ? { sizeBytes: m.sizeBytes } : {}),
      recommended: m.recommended === true,
      ...(m.status === 'extracting' ? { unpacking: true as const } : {}),
      state: STATES[m.status],
      ...(typeof m.progress === 'number' ? { progress: m.progress } : {}),
    })),
  }
}

/** orca가 오류 글로 주는 이유를 사람이 읽을 말로 바꾼다. 모르는 이유는 그대로 올린다. */
const REASONS: Record<string, string> = {
  voice_dictation_disabled: '이 기기의 orca에서 받아쓰기가 꺼져 있다.',
  voice_model_not_selected: '받아쓰기 모델을 고르지 않았다.',
  dictation_model_busy: '받아쓰기 모델을 다른 곳에서 쓰고 있다. 잠시 뒤 다시 한다.',
  dictation_session_limit: '이 기기에서 받아쓰기가 이미 여러 개 돌고 있다. 잠시 뒤 다시 한다.',
  dictation_stream_not_started: '받아쓰기가 끊겼다. 다른 화면에서 새로 시작했거나 오래 멈춰 있었다.',
  dictation_canceled: '받아쓰기가 취소됐다.',
}
export class SpeechRefused extends Error {
  constructor(readonly reason: string) {
    super(REASONS[reason]!)
    this.name = 'SpeechRefused'
  }
}

async function call<T>(
  conn: OrcaConnection,
  method: string,
  params: object | undefined,
  shape: z.ZodType<T>,
  opts?: CallOptions,
): Promise<T> {
  try {
    return await callOrca(conn, method, params, shape, opts)
  } catch (e) {
    if (e instanceof OrcaRpcError)
      for (const r of Object.keys(REASONS)) if (e.message.includes(r)) throw new SpeechRefused(r)
    throw e
  }
}

const Handle = z.object({ dictationId: z.string() })

const KeyStatus = z.object({ configured: z.boolean(), protection: z.enum(['sealed', 'plaintext']).nullable() })
export const orcaSpeech = {
  manage: async (conn: OrcaConnection, edit: SpeechChange, locale: string): Promise<SpeechChangeResult> => {
    switch (edit.op) {
      case 'vocabulary': {
        const result = await call(
          conn,
          'speech.models.list',
          { locale, ...(edit.worktreeId ? { worktreeId: edit.worktreeId } : {}) },
          z.object({
            dictationTerms: z
              .array(z.object({ term: z.string().min(1).max(100), heardAs: z.string().max(100).optional() }))
              .max(1000)
              .optional(),
          }),
        )
        return result.dictationTerms ? { terms: result.dictationTerms } : {}
      }
      case 'keyStatus':
      case 'keyClear':
      case 'keySet': {
        const key = await call(conn, 'speech.openAiKey.status', undefined, KeyStatus)
        if (edit.op === 'keyStatus') return { key }
        if (key.configured !== (edit.op === 'keyClear' || edit.configured)) throw new Error('키 상태가 바뀌었습니다.')
        return {
          key:
            edit.op === 'keyClear'
              ? await call(conn, 'speech.openAiKey.clear', undefined, KeyStatus)
              : await call(conn, 'speech.openAiKey.set', { apiKey: edit.apiKey }, KeyStatus, { timeoutMs: 30000 }),
        }
      }
      case 'delete': {
        const current = await call(conn, 'speech.models.list', { locale }, Setup)
        if (
          (current.selectedModelId === edit.modelId) !== edit.selected ||
          !current.models.some((m) => m.id === edit.modelId && m.provider === 'local' && m.status === 'ready')
        )
          throw new Error('모델 상태가 바뀌었습니다.')
        return { setup: mapSetup(await call(conn, 'speech.models.delete', { locale, modelId: edit.modelId }, Setup)) }
      }
      default: {
        const patch =
          edit.op === 'mode'
            ? { dictationMode: edit.mode === 'hold' ? 'hold' : 'toggle', dictationHoldToRecord: edit.mode === 'auto' }
            : { enabled: edit.enabled }
        return { setup: mapSetup(await call(conn, 'speech.dictation.setup', { locale, ...patch }, Setup)) }
      }
    }
  },
  setup: async (conn: OrcaConnection, locale: string) =>
    mapSetup(await call(conn, 'speech.models.list', { locale }, Setup)),
  /** 기기 orca의 설정을 바꾼다. 사용자가 고른 때만 부른다. */
  use: async (conn: OrcaConnection, modelId: string, locale: string) =>
    mapSetup(await call(conn, 'speech.dictation.setup', { enabled: true, modelId, locale }, Setup)),
  /** 내려받기를 시작한다. 진행은 setup으로 본다. */
  download: async (conn: OrcaConnection, modelId: string): Promise<void> => {
    await call(conn, 'speech.models.download', { modelId }, z.object({ started: z.literal(true) }))
  },
  start: async (conn: OrcaConnection, a: { id: string; worktreeId?: string | undefined }): Promise<void> => {
    const params = { dictationId: a.id, ...(a.worktreeId ? { worktreeId: a.worktreeId } : {}) }
    // 큰 모델은 처음 읽는 데 오래 걸린다.
    await call(conn, 'speech.dictation.start', params, Handle, { timeoutMs: 60_000 })
  },
  chunk: async (conn: OrcaConnection, a: { id: string; seq: number; audio: string }): Promise<DictationHeard> => {
    const r = await call(
      conn,
      'speech.dictation.chunk',
      { dictationId: a.id, audioBase64: a.audio, sampleRate: DICTATION_RATE, seq: a.seq },
      Handle.extend({ text: z.string().optional(), audioLimitReached: z.literal(true).optional() }),
    )
    return {
      ...(r.text !== undefined ? { text: r.text } : {}),
      ...(r.audioLimitReached ? { full: true as const } : {}),
    }
  },
  finish: async (conn: OrcaConnection, id: string): Promise<{ text: string }> => {
    const shape = Handle.extend({ text: z.string() })
    // 말을 다 들은 뒤 한꺼번에 바꾸는 모델과 글 다듬기를 기다린다.
    const r = await call(conn, 'speech.dictation.finish', { dictationId: id }, shape, { timeoutMs: 120_000 })
    return { text: r.text }
  },
  cancel: async (conn: OrcaConnection, id: string): Promise<void> => {
    await call(conn, 'speech.dictation.cancel', { dictationId: id }, Handle)
  },
}
export type OrcaSpeech = typeof orcaSpeech
