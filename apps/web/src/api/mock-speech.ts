import type { SpeechSetup } from '@pitter/protocol'
import type { PitterClient } from './client.js'

/** Dictation for mockups: off at first, and the chosen model downloads within a few seconds. */
export function createMockSpeech(): PitterClient['speech'] {
  const hosts = new Map<string, PitterClient['speech']>()
  function get(h: string) {
    if (!hosts.has(h)) hosts.set(h, forHost())
    return hosts.get(h)!
  }
  return {
    manage: (h, e, l) => get(h).manage(h, e, l),
    setup: (h, l) => get(h).setup(h, l),
    use: (h, m, l) => get(h).use(h, m, l),
    download: (h, m) => get(h).download(h, m),
    start: (h, a) => get(h).start(h, a),
    chunk: (h, a) => get(h).chunk(h, a),
    finish: (h, id) => get(h).finish(h, id),
    cancel: (h, id) => get(h).cancel(h, id),
  }
}
function forHost(): PitterClient['speech'] {
  let configured = false
  let state: SpeechSetup = {
    enabled: false,
    mode: 'auto',
    silence: 60,
    removeFillerWords: true,
    models: [
      { id: 'openai-gpt-transcribe', label: 'OpenAI', where: 'cloud', recommended: false, state: 'none' },
      {
        id: 'parakeet-tdt-0.6b-v3-int8',
        label: 'Parakeet TDT v3',
        where: 'device',
        sizeBytes: 487e6,
        recommended: false,
        state: 'none',
      },
      {
        id: 'sense-voice-zh-en-ja-ko-yue',
        label: 'SenseVoice',
        where: 'device',
        sizeBytes: 239e6,
        recommended: true,
        state: 'none',
      },
      {
        id: 'whisper-tiny',
        label: 'Whisper Tiny',
        where: 'device',
        sizeBytes: 104e6,
        recommended: false,
        state: 'ready',
      },
    ],
  }
  const update = (id: string, p: Partial<SpeechSetup['models'][number]>) => {
    state = { ...state, models: state.models.map((m) => (m.id === id ? { ...m, ...p } : m)) }
  }
  const words = 'Check the attached screen and fix the margins'.split(' ')
  let heard = 0
  return {
    manage: async (_h, e) => {
      if (e.op === 'vocabulary') return { terms: [{ term: 'TypeScript', heardAs: '타입 스크립트' }] }
      if (e.op === 'mode') state = { ...state, mode: e.mode }
      else if (e.op === 'enabled') state = { ...state, enabled: e.enabled }
      else if (e.op === 'delete') {
        update(e.modelId, { state: 'none' })
        if (state.modelId === e.modelId) {
          delete state.modelId
          state.enabled = false
        }
      } else {
        if (e.op !== 'keyStatus') {
          configured = e.op === 'keySet'
          update('openai-gpt-transcribe', { state: configured ? 'ready' : 'none' })
          if (!configured && state.modelId === 'openai-gpt-transcribe') state.enabled = false
        }
        return { key: { configured, protection: configured ? 'sealed' : null } }
      }
      return { setup: state }
    },
    setup: async () => {
      for (const m of state.models)
        if (m.state === 'downloading') {
          const progress = (m.progress ?? 0) + 0.34
          update(m.id, progress >= 1 ? { state: 'ready' } : { progress })
        }
      return state
    },
    use: async (_h, modelId) => (state = { ...state, enabled: true, modelId }),
    download: async (_h, id) => update(id, { state: 'downloading', progress: 0 }),
    start: async () => void (heard = 0),
    chunk: async () => ({ text: words.slice(0, ++heard).join(' ') }),
    finish: async () => ({ text: words.join(' ') }),
    cancel: async () => undefined,
  }
}
