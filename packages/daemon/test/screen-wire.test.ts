import { expect, test } from 'vitest'
import { encodeWire, MAX_WIRE_BYTES, WireReader } from '../src/screen-module/wire.js'

test('restores packets that arrive split or joined', () => {
  const all = Buffer.concat([encodeWire(1, Buffer.from('{}')), encodeWire(2, Buffer.alloc(70_000, 7))])
  const r = new WireReader()
  const got = [...all].flatMap((b) => r.push(Buffer.from([b])))
  expect(got.map((g) => [g.kind, g.body.length])).toEqual([
    [1, 2],
    [2, 70_000],
  ])
  expect(got[1]!.body.every((b) => b === 7)).toBe(true)
  expect(new WireReader().push(all).map((g) => [g.kind, g.body.length])).toEqual([
    [1, 2],
    [2, 70_000],
  ])
  expect(() => new WireReader().push(Buffer.from([0xff, 0xff, 0xff, 0xff, 1]))).toThrow()
})

test('the length is the number of bytes that follow (including the kind)', () => {
  expect([...encodeWire(1, Buffer.from('{}'))]).toEqual([0, 0, 0, 3, 1, 0x7b, 0x7d])
})

test('refuses length 0 and unknown kinds', () => {
  expect(() => new WireReader().push(Buffer.from([0, 0, 0, 0]))).toThrow('length')
  expect(() => new WireReader().push(Buffer.from([0, 0, 0, 1, 3]))).toThrow('kind')
})

test('one packet, including the kind, cannot exceed 8 MiB', () => {
  const largest = encodeWire(2, Buffer.alloc(MAX_WIRE_BYTES - 1))
  expect(new WireReader().push(largest)[0]!.body.length).toBe(8 * 1024 * 1024 - 1)
  expect(() => encodeWire(2, Buffer.alloc(MAX_WIRE_BYTES))).toThrow('length')
  const over = Buffer.alloc(4)
  over.writeUInt32BE(MAX_WIRE_BYTES + 1)
  expect(() => new WireReader().push(over)).toThrow('length')
})
