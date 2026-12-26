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

// orca dictation (speech.*). The orca on that device turns sound into text.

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

/** Turns the reasons orca gives as error text into words people can read. Unknown reasons are passed on as is. */
const REASONS: Record<string, string> = {
  voice_dictation_disabled: 'Dictation is turned off in orca on this device.',
  voice_model_not_selected: 'No dictation model is selected.',
  dictation_model_busy: 'The dictation model is in use elsewhere. Try again in a moment.',
  dictation_session_limit: 'Several dictations are already running on this device. Try again in a moment.',
  dictation_stream_not_started:
    'Dictation was interrupted. It was started again on another screen or was idle for too long.',
  dictation_canceled: 'Dictation was cancelled.',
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
        if (key.configured !== (edit.op === 'keyClear' || edit.configured))
          throw new Error('The key state has changed.')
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
          throw new Error('The model state has changed.')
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
  /** Changes the settings of the device's orca. Called only when the user chose to. */
  use: async (conn: OrcaConnection, modelId: string, locale: string) =>
    mapSetup(await call(conn, 'speech.dictation.setup', { enabled: true, modelId, locale }, Setup)),
  /** Starts the download. Progress is read through setup. */
  download: async (conn: OrcaConnection, modelId: string): Promise<void> => {
    await call(conn, 'speech.models.download', { modelId }, z.object({ started: z.literal(true) }))
  },
  start: async (conn: OrcaConnection, a: { id: string; worktreeId?: string | undefined }): Promise<void> => {
    const params = { dictationId: a.id, ...(a.worktreeId ? { worktreeId: a.worktreeId } : {}) }
    // A large model takes a long time to load the first time.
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
    // Waits for models that convert everything after hearing all of it, and for text cleanup.
    const r = await call(conn, 'speech.dictation.finish', { dictationId: id }, shape, { timeoutMs: 120_000 })
    return { text: r.text }
  },
  cancel: async (conn: OrcaConnection, id: string): Promise<void> => {
    await call(conn, 'speech.dictation.cancel', { dictationId: id }, Handle)
  },
}
export type OrcaSpeech = typeof orcaSpeech
