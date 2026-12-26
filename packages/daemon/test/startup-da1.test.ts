import { expect, test } from 'vitest'
import { StartupDa1 } from '../src/host/startup-da1.js'

test('answers once even a startup query that arrives in the second chunk', () => {
  // The order seen on the Windows host (26300.10251)
  const da1 = new StartupDa1()
  expect(da1.push('\x1b[1t')).toEqual({ rest: '\x1b[1t' })
  expect(da1.push('\x1b[c\x1b[?1004h')).toEqual({ rest: '\x1b[?1004h', reply: '\x1b[?61;4c' })
  expect(da1.push('\x1b[c')).toEqual({ rest: '\x1b[c' })
})

test('finds the query even if it is cut at a chunk boundary', () => {
  const da1 = new StartupDa1()
  expect(da1.push('a\x1b[')).toEqual({ rest: 'a' })
  expect(da1.push('cb')).toEqual({ rest: 'b', reply: '\x1b[?61;4c' })
})

test("after the startup period, leaves the program's queries alone", () => {
  const da1 = new StartupDa1()
  da1.push('x'.repeat(5000))
  expect(da1.push('\x1b[c')).toEqual({ rest: '\x1b[c' })
})
