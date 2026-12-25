export { encodeMonoWav } from '../../../docs/references/orca/src/renderer/src/components/settings/voice/voice-microphone-test-wav'
export {
  createDictationMeterAnalyzerState,
  analyzeDictationAudioChunk,
  DICTATION_METER_WINDOW_MS,
} from '../../../docs/references/orca/src/shared/speech/dictation/dictation-audio-meter'
export { watchDictationSilence } from '../../../docs/references/orca/src/shared/speech/dictation/dictation-silence-stop'
export { createDictationTextPipeline } from '../../../docs/references/orca/src/shared/speech/dictation/dictation-text-pipeline'
import { SPEECH_MODEL_CATALOG } from '../../../docs/references/orca/src/main/speech/model-catalog'
import { speechModelQuality } from '../../../docs/references/orca/src/shared/speech/models/speech-model-quality'
import { DICTATION_LANGUAGES } from '../../../docs/references/orca/src/shared/speech/models/dictation-language'

export const comparisonLanguages = DICTATION_LANGUAGES
export function compareSpeechModel(id: string, language: string) {
  const model = SPEECH_MODEL_CATALOG.find((m) => m.id === id)
  if (!model) return
  return { streaming: model.streaming, quality: speechModelQuality(model, language) }
}
