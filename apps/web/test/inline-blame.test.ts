import { expect, test } from 'vitest'
import { blameLines } from '../src/git/inline-blame.js'

test('tells the authors and blank lines of CRLF source apart even after inserting or deleting lines', () => {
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
