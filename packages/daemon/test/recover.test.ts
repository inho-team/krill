import { expect, test } from 'vitest'
import { recover } from '../src/recover.js'

const b = (s: string) => Buffer.from(s)
const run = (log: string, received: string | undefined, replay: string, truncated: boolean) => {
  const { gap, rest } = recover({
    log: b(log),
    ...(received === undefined ? {} : { received: b(received) }),
    replay: b(replay),
    truncated,
  })
  return { gap, rest: rest.toString() }
}

const LOG = 'old-0123456789-abcdefgh'
const END = LOG.slice(3)

test('if the replay buffer has everything from the start, continues after the log', () => {
  expect(run('abab', 'abX', 'abababX', false)).toEqual({ gap: false, rest: 'abX' })
  expect(run('', '', '', false)).toEqual({ gap: false, rest: '' })
})

test('continues if a replay buffer with its front cut off starts at the end of the log', () => {
  expect(run(LOG, 'new', `${END}new`, true)).toEqual({ gap: false, rest: 'new' })
})

test('fills in from the replay buffer the output the old daemon received but did not log', () => {
  expect(run(LOG, 'new', `${END}LOSTnew`, true)).toEqual({ gap: false, rest: 'LOSTnew' })
})

test('if there is a front part missing from the log, the same characters simply appeared again later', () => {
  // In reality the long output after the log was pushed out of the replay buffer.
  expect(run(LOG, `a-lot-lost ${LOG} end`, `lost ${LOG} end`, true).gap).toBe(true)
  expect(run(LOG, '', `lost ${LOG} end`, true).gap).toBe(true)
})

test('it is not continuous if it does not contain all of the received output', () => {
  expect(run(LOG, `lost!${END}new`, `${END}new`, true)).toEqual({ gap: true, rest: `lost!${END}new` })
  // The replay buffer was already cleared.
  expect(run('', 'last words', '', false)).toEqual({ gap: true, rest: 'last words' })
})

test('does not join by length if the log has a hole', () => {
  expect(run('aXc', 'new', 'abcdnew', false)).toEqual({ gap: true, rest: 'new' })
})

test('is not certain if the overlap is too short or fits in several places', () => {
  expect(run(LOG, 'new', 'ghnew', true)).toEqual({ gap: true, rest: 'new' })
  expect(run('12'.repeat(30), 'n', `${'12'.repeat(20)}n`, true)).toEqual({ gap: true, rest: 'n' })
})

test('if a live shell produced no new output, does not append what is already logged again', () => {
  expect(run('aXc', '', 'abcd', false)).toEqual({ gap: true, rest: '' })
})

test('with no log, or a shell that already ended, uses at least the replay buffer', () => {
  expect(run('', 'new', 'oldnew', true)).toEqual({ gap: true, rest: 'oldnew' })
  expect(run('123', undefined, 'bbbb', true)).toEqual({ gap: true, rest: 'bbbb' })
})
