import { expect, test } from 'vitest'
import { saveVocabulary, vocabulary, createSpellingPass, type Vocabulary } from '../src/voice/vocabulary.js'

test('skips aliases and applies only filler removal when there is no device dictionary', () => {
  const data: Vocabulary = { language: 'ko', removeFillers: true, terms: [{ term: 'Pitter', heardAs: '피터' }] }
  expect(createSpellingPass(data, undefined)('음, 피터에서는')).toBe('피터에서는')
  expect(createSpellingPass(data, [])('음, 피터에서는')).toBe('Pitter에서는')
  expect(createSpellingPass({ ...data, removeFillers: false }, [])('음, 피터에서는')).toBe('음, Pitter에서는')
})
test('an old edit does not overwrite words changed in another window', () => {
  const prev = vocabulary('device')
  const next = { ...prev, terms: [{ term: 'Pitter' }] }
  expect(saveVocabulary('device', prev, next)).toBe(true)
  expect(saveVocabulary('device', prev, { ...prev, removeFillers: true })).toBe(false)
  expect(vocabulary('device')).toEqual(next)
  expect(vocabulary('other').terms).toEqual([])
})

test('does not turn a spelling confirmed by the device back into a personal alias, even in languages without spaces', () => {
  const data: Vocabulary = { language: 'ja', removeFillers: false, terms: [{ term: 'Pitter', heardAs: 'ピッター' }] }
  expect(createSpellingPass(data, [{ term: 'ピッター' }])('ピッターです')).toBe('ピッターです')
})
