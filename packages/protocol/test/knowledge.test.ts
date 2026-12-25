import { describe, expect, test } from 'vitest'
import {
  KNOWLEDGE_QUESTION_MAX,
  KnowledgeAsk,
  KnowledgeSource,
  knowledgeStartsWithAi,
  KnowledgeTopicCreate,
  KnowledgeUrl,
} from '../src/index.js'

const source = {
  id: 'source01',
  topicId: 'topic001',
  kind: 'pdf',
  title: '환불 안내서',
  addedAt: 1,
  ai: true,
  original: 'original.pdf',
  status: 'ready',
}

describe('지식 형식', () => {
  test('모르는 주제 종류와 자료 종류, 상태, 이유를 받지 않는다', () => {
    expect(KnowledgeTopicCreate.safeParse({ name: '결제', kind: 'work' }).success).toBe(true)
    expect(KnowledgeTopicCreate.safeParse({ name: '결제', kind: 'secret' }).success).toBe(false)
    expect(KnowledgeSource.safeParse(source).success).toBe(true)
    for (const wrong of [{ kind: 'docx' }, { status: 'lost' }, { reason: 'bored' }])
      expect(KnowledgeSource.safeParse({ ...source, ...wrong }).success, JSON.stringify(wrong)).toBe(false)
  })

  test('빈 이름과 폴더를 벗어나거나 숨는 이름을 받지 않는다', () => {
    for (const name of [
      '',
      '  ',
      '.',
      '..',
      '../밖',
      'a/b',
      'a\\b',
      'a:b',
      '.숨김',
      '끝점.',
      'a\nb',
      'a\0',
      'ㄱ'.repeat(81),
    ])
      expect(KnowledgeTopicCreate.safeParse({ name, kind: 'dev' }).success, JSON.stringify(name)).toBe(false)
  })

  test('이름을 다듬고 NFC로 맞춘다', () => {
    expect(KnowledgeTopicCreate.parse({ name: ` ${'결제 업무'.normalize('NFD')} `, kind: 'work' }).name).toBe(
      '결제 업무',
    )
  })

  test('업무 지식만 AI에 보내지 않는 채로 시작한다', () => {
    expect((['dev', 'study', 'work'] as const).map(knowledgeStartsWithAi)).toEqual([true, true, false])
  })

  test('빈 질문과 너무 긴 질문을 받지 않는다', () => {
    const ask = (question: string) => KnowledgeAsk.safeParse({ topicId: 'topic001', question }).success
    expect(ask('가'.repeat(KNOWLEDGE_QUESTION_MAX))).toBe(true)
    expect(ask('가'.repeat(KNOWLEDGE_QUESTION_MAX + 1))).toBe(false)
    expect(ask(' \n ')).toBe(false)
  })

  test('폴더를 벗어나는 ID와 원본 이름을 받지 않는다', () => {
    expect(KnowledgeAsk.safeParse({ topicId: '../../etc', question: '?' }).success).toBe(false)
    expect(KnowledgeSource.safeParse({ ...source, original: '../../secret.pdf' }).success).toBe(false)
  })

  test('http와 https 주소만 받는다', () => {
    for (const url of ['file:///etc/hosts', 'javascript:alert(1)', 'example.com', 'https://a b'])
      expect(KnowledgeUrl.safeParse(url).success, url).toBe(false)
    expect(KnowledgeUrl.safeParse('https://example.com/글').success).toBe(true)
  })
})
