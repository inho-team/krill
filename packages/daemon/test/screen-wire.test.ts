import { expect, test } from 'vitest'
import { encodeWire, MAX_WIRE_BYTES, WireReader } from '../src/screen-module/wire.js'

test('쪼개지거나 붙어 온 묶음을 되살린다', () => {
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

test('길이는 뒤따르는 바이트 수(종류 포함)다', () => {
  expect([...encodeWire(1, Buffer.from('{}'))]).toEqual([0, 0, 0, 3, 1, 0x7b, 0x7d])
})

test('길이 0과 모르는 종류를 거절한다', () => {
  expect(() => new WireReader().push(Buffer.from([0, 0, 0, 0]))).toThrow('길이')
  expect(() => new WireReader().push(Buffer.from([0, 0, 0, 1, 3]))).toThrow('종류')
})

test('한 묶음은 종류까지 8 MiB를 넘지 못한다', () => {
  const largest = encodeWire(2, Buffer.alloc(MAX_WIRE_BYTES - 1))
  expect(new WireReader().push(largest)[0]!.body.length).toBe(8 * 1024 * 1024 - 1)
  expect(() => encodeWire(2, Buffer.alloc(MAX_WIRE_BYTES))).toThrow('길이')
  const over = Buffer.alloc(4)
  over.writeUInt32BE(MAX_WIRE_BYTES + 1)
  expect(() => new WireReader().push(over)).toThrow('길이')
})
