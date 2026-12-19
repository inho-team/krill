import { expect, test } from 'vitest'
import { encodeWrite, FrameDecoder } from '../src/frame.js'

test('나뉘어 온 프레임을 합친다', () => {
  const frame = Buffer.from([0, 0, 0, 11, 0x82, 0, 0, 0, 7, 0, 0, 0, 0, 0xed, 0x95, 0x9c])
  const d = new FrameDecoder()
  expect(d.push(frame.subarray(0, 14))).toEqual([])
  expect(d.push(frame.subarray(14))).toEqual([{ kind: 'data', ptyId: 7, data: Buffer.from('한') }])
})

test('16 MiB를 넘는 길이는 오류', () => {
  expect(() => new FrameDecoder().push(Buffer.from([0x01, 0, 0, 1, 0x81]))).toThrow(/16777217/)
})

test('쓰기 프레임', () => {
  expect(encodeWrite(7, Buffer.from('a'))).toEqual(Buffer.from([0, 0, 0, 5, 0x02, 0, 0, 0, 7, 0x61]))
})
