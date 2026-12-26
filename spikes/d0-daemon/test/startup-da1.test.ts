import { expect, test } from 'vitest'
import { StartupDa1 } from '../src/startup-da1.js'

test('answers once even to a startup query that comes in the second piece', () => {
  // Order observed on the Windows host (26300.10251)
  const da1 = new StartupDa1()
  expect(da1.push('\x1b[1t')).toEqual({ rest: '\x1b[1t' })
  expect(da1.push('\x1b[c\x1b[?1004h')).toEqual({ rest: '\x1b[?1004h', reply: '\x1b[?61;4c' })
  expect(da1.push('\x1b[c')).toEqual({ rest: '\x1b[c' })
})

test('finds the query even when cut at a piece boundary', () => {
  const da1 = new StartupDa1()
  expect(da1.push('a\x1b[')).toEqual({ rest: 'a' })
  expect(da1.push('cb')).toEqual({ rest: 'b', reply: '\x1b[?61;4c' })
})

test('does not touch queries of programs after the startup period', () => {
  const da1 = new StartupDa1()
  da1.push('x'.repeat(5000))
  expect(da1.push('\x1b[c')).toEqual({ rest: '\x1b[c' })
})
