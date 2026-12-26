import { expect, test } from 'vitest'
import { encodeWrite, FrameDecoder } from '../src/host/frame.js'

test('joins a frame that arrives in pieces', () => {
  const frame = Buffer.from([0, 0, 0, 11, 0x82, 0, 0, 0, 7, 0, 0, 0, 0, 0xed, 0x95, 0x9c])
  const d = new FrameDecoder()
  expect(d.push(frame.subarray(0, 14))).toEqual([])
  expect(d.push(frame.subarray(14))).toEqual([{ kind: 'data', ptyId: 7, data: Buffer.from('한') }])
})

test('a length over 16 MiB is an error', () => {
  expect(() => new FrameDecoder().push(Buffer.from([0x01, 0, 0, 1, 0x81]))).toThrow(/16777217/)
})

test('write frame', () => {
  expect(encodeWrite(7, Buffer.from('a'))).toEqual(Buffer.from([0, 0, 0, 5, 0x02, 0, 0, 0, 7, 0x61]))
})

test('no bytes are lost when one Korean character is split across two data frames', () => {
  const part = (...bytes: number[]) => Buffer.from([0, 0, 0, 8 + bytes.length, 0x82, 0, 0, 0, 7, 0, 0, 0, 0, ...bytes])
  const frames = new FrameDecoder().push(Buffer.concat([part(0xea), part(0xb0, 0x80)]))
  expect(Buffer.concat(frames.map((f) => (f.kind === 'data' ? f.data : Buffer.alloc(0)))).toString()).toBe('가')
})
