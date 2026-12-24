import { expect, test } from 'vitest'
import { saveVocabulary, vocabulary, createSpellingPass, type Vocabulary } from '../src/voice/vocabulary.js'

test('기기 사전이 없으면 별칭을 건너뛰고 군더더기 제거 설정만 적용한다', () => {
  const data: Vocabulary = { language: 'ko', removeFillers: true, terms: [{ term: 'Pitter', heardAs: '피터' }] }
  expect(createSpellingPass(data, undefined)('음, 피터에서는')).toBe('피터에서는')
  expect(createSpellingPass(data, [])('음, 피터에서는')).toBe('Pitter에서는')
  expect(createSpellingPass({ ...data, removeFillers: false }, [])('음, 피터에서는')).toBe('음, Pitter에서는')
})
test('다른 창이 바꾼 단어를 오래된 편집으로 덮어쓰지 않는다', () => {
  const prev = vocabulary('device')
  const next = { ...prev, terms: [{ term: 'Pitter' }] }
  expect(saveVocabulary('device', prev, next)).toBe(true)
  expect(saveVocabulary('device', prev, { ...prev, removeFillers: true })).toBe(false)
  expect(vocabulary('device')).toEqual(next)
  expect(vocabulary('other').terms).toEqual([])
})

test('띄어쓰기가 없는 언어에서도 기기가 확정한 표기를 개인 별칭으로 다시 바꾸지 않는다', () => {
  const data: Vocabulary = { language: 'ja', removeFillers: false, terms: [{ term: 'Pitter', heardAs: 'ピッター' }] }
  expect(createSpellingPass(data, [{ term: 'ピッター' }])('ピッターです')).toBe('ピッターです')
})
