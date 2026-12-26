import { expect, test } from 'vitest'
import { comparisonLanguages, compareSpeechModel } from '../src/dictation.js'

test('distinguishes character and word error rates per language for the same model', () => {
  expect(new Set(comparisonLanguages).size).toBe(57)
  expect(compareSpeechModel('whisper-tiny', 'ko')).toMatchObject({
    streaming: false,
    quality: { kind: 'rated', tier: 1, errorRate: { metric: 'cer', percent: 24.9, clips: 5, test: 'fleurs' } },
  })
  expect(compareSpeechModel('whisper-tiny', 'en')?.quality).toMatchObject({
    kind: 'rated',
    tier: 2,
    errorRate: { metric: 'wer', percent: 13, clips: 73, test: 'librispeech' },
  })
})

test('in the pinned version, distinguishes an unknown model, an unsupported language and a missing measurement', () => {
  expect(compareSpeechModel('new-model', 'ko')).toBeUndefined()
  expect(compareSpeechModel('parakeet-tdt-0.6b-v3-int8', 'ko')?.quality.kind).toBe('unsupported')
  expect(compareSpeechModel('openai-gpt-transcribe', 'ko')?.quality.kind).toBe('unmeasured')
  expect(compareSpeechModel('parakeet-unified-en-0.6b', 'en')?.streaming).toBe(true)
})
