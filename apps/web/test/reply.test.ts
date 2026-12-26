import { expect, test } from 'vitest'
import { readQuote, replyExcerpt, replyText } from '../src/agent/reply.js'

test('does not repeat quotes, and preserves bullets and line breaks inside code', () => {
  const text = replyText('# Answer\n~~~\n- x\n~~~', { id: 'a', author: 'agent', excerpt: 'before\n\nafter' }, 'Claude')
  expect(readQuote(text)).toEqual({
    author: 'agent',
    label: 'Claude',
    excerpt: 'before\n\nafter',
    rest: '# Answer\n~~~\n- x\n~~~',
  })
  expect(replyExcerpt(text)).toBe('Answer\n- x')
  expect(readQuote('> Replying to my earlier message:\nbody')).toBeNull()
  expect(replyExcerpt('𠮷'.repeat(501))).toBe('𠮷'.repeat(499) + '…')
})
