import type { ProjectTerms } from '@pitter/protocol'
// @ts-ignore The bundle built from the pinned Orca source has no type declarations.
import * as bundle from '../out/dictation.mjs'
type Meter = { lastSpeechAt: number; level: number; isClipping: boolean }
const meter: {
  encodeMonoWav(samples: Float32Array, rate: number): Blob
  createDictationTextPipeline(
    model: { language: string } | undefined,
    settings: { removeFillerWords: boolean },
    terms: ProjectTerms,
  ): ((text: string) => string) | null
  createDictationMeterAnalyzerState(): Meter
  analyzeDictationAudioChunk(samples: Float32Array, now: number, state: Meter): Meter
  DICTATION_METER_WINDOW_MS: number
  watchDictationSilence(last: () => number, now: () => number, delay: number, stop: () => void): () => void
} = bundle
export const encodeMonoWav = meter.encodeMonoWav
export function silenceMonitor(rate: number) {
  let state = meter.createDictationMeterAnalyzerState()
  const width = (rate * meter.DICTATION_METER_WINDOW_MS) / 1000
  const now = () => performance.now()
  return {
    feed(samples: Float32Array) {
      for (let i = 0; i < samples.length; i += width)
        state = meter.analyzeDictationAudioChunk(samples.subarray(i, i + width), now(), state)
      return state
    },
    watch(seconds: number, stop: () => void) {
      return meter.watchDictationSilence(() => state.lastSpeechAt, now, seconds * 1000, stop)
    },
  }
}

/** Spellings corrected on the device match before personal aliases with the same key. Device aliases are not replaced twice. */
export function spellingPass(personal: ProjectTerms, host: ProjectTerms, language: string, removeFillers: boolean) {
  const protectedTerms = personal.length ? host.map(({ term }) => ({ term, heardAs: term })) : []
  const spellings = new Set(host.map(({ term }) => term))
  const filtered = personal.filter((row) => !row.heardAs || !spellings.has(row.heardAs))
  const apply = meter.createDictationTextPipeline(
    language === 'auto' ? undefined : { language },
    { removeFillerWords: removeFillers },
    [...protectedTerms, ...filtered],
  )
  return apply ?? ((text: string) => text)
}

export type SpeechRating =
  | { kind: 'unsupported' | 'unmeasured' }
  | {
      kind: 'rated'
      tier: 1 | 2 | 3 | 4 | 5
      errorRate: {
        percent: number
        metric: 'cer' | 'wer'
        test: 'librispeech' | 'fleurs'
        clips: number
        measuredOn: string
      }
    }

export const comparisonLanguages: readonly string[] = bundle.comparisonLanguages
export const compareSpeechModel: (
  id: string,
  language: string,
) => { streaming: boolean; quality: SpeechRating } | undefined = bundle.compareSpeechModel
