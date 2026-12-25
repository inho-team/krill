import { expect, test } from 'vitest'
import { readQuote, replyExcerpt, replyText } from '../src/agent/reply.js'

test('인용을 반복하지 않고 코드 안의 글머리 기호와 줄바꿈을 보존한다', () => {
  const text = replyText('# 답변\n~~~\n- x\n~~~', { id: 'a', author: 'agent', excerpt: '앞\n\n뒤' }, 'Claude')
  expect(readQuote(text)).toEqual({
    author: 'agent',
    label: 'Claude',
    excerpt: '앞\n\n뒤',
    rest: '# 답변\n~~~\n- x\n~~~',
  })
  expect(replyExcerpt(text)).toBe('답변\n- x')
  expect(readQuote('> Replying to my earlier message:\n본문')).toBeNull()
  expect(replyExcerpt('𠮷'.repeat(501))).toBe('𠮷'.repeat(499) + '…')
})
