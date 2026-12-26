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
  title: 'Refund guide',
  addedAt: 1,
  ai: true,
  original: 'original.pdf',
  status: 'ready',
}

describe('knowledge format', () => {
  test('rejects unknown topic kinds, source kinds, states and reasons', () => {
    expect(KnowledgeTopicCreate.safeParse({ name: 'Payments', kind: 'work' }).success).toBe(true)
    expect(KnowledgeTopicCreate.safeParse({ name: 'Payments', kind: 'secret' }).success).toBe(false)
    expect(KnowledgeSource.safeParse(source).success).toBe(true)
    for (const wrong of [{ kind: 'docx' }, { status: 'lost' }, { reason: 'bored' }])
      expect(KnowledgeSource.safeParse({ ...source, ...wrong }).success, JSON.stringify(wrong)).toBe(false)
  })

  test('rejects empty names and names that leave the folder or are hidden', () => {
    for (const name of [
      '',
      '  ',
      '.',
      '..',
      '../outside',
      'a/b',
      'a\\b',
      'a:b',
      '.hidden',
      'ends with a dot.',
      'a\nb',
      'a\0',
      'ㄱ'.repeat(81),
    ])
      expect(KnowledgeTopicCreate.safeParse({ name, kind: 'dev' }).success, JSON.stringify(name)).toBe(false)
  })

  test('trims the name and normalizes it to NFC', () => {
    expect(KnowledgeTopicCreate.parse({ name: ` ${'결제 업무'.normalize('NFD')} `, kind: 'work' }).name).toBe(
      '결제 업무',
    )
  })

  test('only work knowledge starts without being sent to AI', () => {
    expect((['dev', 'study', 'work'] as const).map(knowledgeStartsWithAi)).toEqual([true, true, false])
  })

  test('rejects empty and overly long questions', () => {
    const ask = (question: string) => KnowledgeAsk.safeParse({ topicId: 'topic001', question }).success
    expect(ask('가'.repeat(KNOWLEDGE_QUESTION_MAX))).toBe(true)
    expect(ask('가'.repeat(KNOWLEDGE_QUESTION_MAX + 1))).toBe(false)
    expect(ask(' \n ')).toBe(false)
  })

  test('rejects IDs and original names that leave the folder', () => {
    expect(KnowledgeAsk.safeParse({ topicId: '../../etc', question: '?' }).success).toBe(false)
    expect(KnowledgeSource.safeParse({ ...source, original: '../../secret.pdf' }).success).toBe(false)
  })

  test('accepts only http and https addresses', () => {
    for (const url of ['file:///etc/hosts', 'javascript:alert(1)', 'example.com', 'https://a b'])
      expect(KnowledgeUrl.safeParse(url).success, url).toBe(false)
    expect(KnowledgeUrl.safeParse('https://example.com/글').success).toBe(true)
  })
})
