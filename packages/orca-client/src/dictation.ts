// @ts-ignore 고정된 Orca 소스를 묶은 산출물에는 타입 선언이 없다.
import * as bundle from '../out/dictation.mjs'
type Meter = { lastSpeechAt: number }
const meter: {
  createDictationMeterAnalyzerState(): Meter
  analyzeDictationAudioChunk(samples: Float32Array, now: number, state: Meter): Meter
  DICTATION_METER_WINDOW_MS: number
  watchDictationSilence(last: () => number, now: () => number, delay: number, stop: () => void): () => void
} = bundle
export function silenceMonitor(rate: number) {
  let state = meter.createDictationMeterAnalyzerState()
  const width = (rate * meter.DICTATION_METER_WINDOW_MS) / 1000
  const now = () => performance.now()
  return {
    feed(samples: Float32Array) {
      for (let i = 0; i < samples.length; i += width)
        state = meter.analyzeDictationAudioChunk(samples.subarray(i, i + width), now(), state)
    },
    watch(seconds: number, stop: () => void) {
      return meter.watchDictationSilence(() => state.lastSpeechAt, now, seconds * 1000, stop)
    },
  }
}
