import { expect, test } from 'vitest'
import { blameLines } from '../src/git/inline-blame.js'

test('줄을 삽입하거나 삭제해도 CRLF 원문의 작성자와 빈 줄을 구분한다', () => {
  const a = { oid: 'a'.repeat(40), author: 'a', authorEmail: '', authorTime: 1, summary: '' }
  const b = { ...a, oid: 'b'.repeat(40), author: 'b' }
  const result = blameLines(
    {
      kind: 'ready',
      headOid: b.oid,
      headText: 'one\r\ntwo\r\n\r\nthree\r\n',
      ranges: [1, 2, 0, 3, 2, 1],
      commits: [a, b],
    },
    'new\none\n\nthree\n',
  )
  expect([...result]).toEqual([
    [1, null],
    [2, a],
    [3, b],
    [4, b],
  ])
})
