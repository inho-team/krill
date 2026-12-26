import { expect, test } from 'vitest'
import { SequenceGate } from '../src/sequence-gate.js'

/** Wherever it is cut: joined, it is the original, and the first part always ends at a complete point. */
const samples = [
  'a\x1b[31mb',
  '가🙂',
  '\x1b]0;제목\x07x',
  '\x1b]8;;u\x1b\\x',
  '\x1bPq#0\x1b\\x',
  '\x1b(Bx',
  '\x1b7x',
  '\x1b\x1b[1mx',
]

// oxlint-disable-next-line no-control-regex
const UNFINISHED = /\x1b(\(|\[[\d;]*|[\]P][^\x07\x1b]*\x1b?)?$/

test('holds incomplete control sequences and characters until the rest arrives', () => {
  for (const sample of samples) {
    const bytes = Buffer.from(sample)
    for (let cut = 1; cut < bytes.length; cut++) {
      const gate = new SequenceGate()
      const first = gate.push(bytes.subarray(0, cut))
      expect(Buffer.concat([first, gate.held])).toEqual(bytes.subarray(0, cut))
      const second = gate.push(bytes.subarray(cut))
      expect(Buffer.concat([first, second])).toEqual(bytes)
      expect(gate.held).toHaveLength(0)
      expect(first.toString()).not.toContain('\uFFFD')
      expect(first.toString()).not.toMatch(UNFINISHED)
    }
  }
})

test('does not wait for what is complete', () => {
  for (const whole of ['\x1b[31m', '가', '\x1b]0;t\x07', '\x1b[?2004h\r\n', '\x1b7']) {
    expect(new SequenceGate().push(Buffer.from(whole)).toString()).toBe(whole)
  }
})

test('does not hold invalid bytes or never-ending strings forever', () => {
  const gate = new SequenceGate()
  expect(gate.push(Buffer.from([0xec, 0x41])).toString('latin1')).toBe('\xecA')
  gate.push(Buffer.from('\x1b]0;'))
  let out = 0
  for (let i = 0; i < 40; i++) out += gate.push(Buffer.alloc(4096, 'x')).length
  expect(out).toBeGreaterThan(0)
  expect(gate.held.length).toBeLessThanOrEqual(65_536)
})
