import type { SpeechSetup } from '@pitter/protocol'
import type { PitterClient } from './client.js'

/** 시안용 받아쓰기: 처음에는 꺼져 있고, 고른 모델이 몇 초 만에 받아진다. */
export function createMockSpeech(): PitterClient['speech'] {
  let state: SpeechSetup = {
    enabled: false,
    models: [
      {
        id: 'parakeet',
        label: 'Parakeet TDT v3',
        where: 'device',
        sizeBytes: 487e6,
        recommended: false,
        state: 'none',
      },
      { id: 'sense', label: 'SenseVoice', where: 'device', sizeBytes: 239e6, recommended: true, state: 'none' },
      { id: 'whisper', label: 'Whisper Tiny', where: 'device', sizeBytes: 104e6, recommended: false, state: 'ready' },
    ],
  }
  const update = (id: string, p: Partial<SpeechSetup['models'][number]>) => {
    state = { ...state, models: state.models.map((m) => (m.id === id ? { ...m, ...p } : m)) }
  }
  const words = '첨부한 화면을 보고 여백을 고쳐 줘'.split(' ')
  let heard = 0
  return {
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
