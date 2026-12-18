import { expect, test } from 'vitest'
import * as z from 'zod'
import { expectShape, UnexpectedOrcaResponse } from '../src/expect-shape.js'

const schema = z.object({ handle: z.string() })

test('expectShape returns the parsed value when it matches', () => {
  expect(expectShape('terminal.create', { handle: 't1', extra: 1 }, schema)).toEqual({ handle: 't1' })
})

test('expectShape throws with method and received value on mismatch', () => {
  let caught: unknown
  try {
    expectShape('terminal.create', { nope: 1 }, schema)
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(UnexpectedOrcaResponse)
  const e = caught as UnexpectedOrcaResponse
  expect(e.method).toBe('terminal.create')
  expect(e.received).toEqual({ nope: 1 })
  expect(e.issues.length).toBeGreaterThan(0)
  expect(e.message).toContain('terminal.create')
})
