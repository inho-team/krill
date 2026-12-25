import { describe, expect, it } from 'vitest'
import { DEVICE_TEXT_MAX, DeviceInput, decodeDeviceFrame, encodeDeviceFrame } from '../src/index.js'

describe('DeviceInput', () => {
  it('경계 안의 터치를 받는다', () => {
    expect(DeviceInput.safeParse({ type: 'touch', phase: 'begin', x: 0, y: 1 }).success).toBe(true)
  })
  it('범위 밖 좌표를 거절한다', () => {
    expect(DeviceInput.safeParse({ type: 'touch', phase: 'move', x: 1.01, y: 0.5 }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'touch', phase: 'move', x: 0.5, y: -0.01 }).success).toBe(false)
  })
  it('글자는 정한 길이까지', () => {
    expect(DeviceInput.safeParse({ type: 'text', text: 'a'.repeat(DEVICE_TEXT_MAX) }).success).toBe(true)
    expect(DeviceInput.safeParse({ type: 'text', text: 'a'.repeat(DEVICE_TEXT_MAX + 1) }).success).toBe(false)
  })
  it('모르는 type·버튼·키를 거절한다', () => {
    expect(DeviceInput.safeParse({ type: 'shake' }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'button', name: 'volume' }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'key', key: 'f1' }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'button', name: 'lock' }).success).toBe(true)
    expect(DeviceInput.safeParse({ type: 'rotate' }).success).toBe(true)
  })
})

describe('기기 프레임', () => {
  it('머리를 왕복한다', () => {
    const bytes = encodeDeviceFrame(3, 576, 1280, 1234.5, new Uint8Array([7, 8, 9]))
    expect(bytes.length).toBe(19)
    const f = decodeDeviceFrame(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    )
    expect(f.kind).toBe(3)
    expect(f.width).toBe(576)
    expect(f.height).toBe(1280)
    expect(f.ptsMs).toBe(1234.5)
    expect([...f.data]).toEqual([7, 8, 9])
  })
  it('16바이트보다 짧으면 오류', () => {
    expect(() => decodeDeviceFrame(new ArrayBuffer(15))).toThrow(/16/)
  })
  it('모르는 kind는 오류', () => {
    const b = encodeDeviceFrame(1, 1, 1, 0, new Uint8Array())
    b[0] = 9
    expect(() => decodeDeviceFrame(b.buffer as ArrayBuffer)).toThrow(/kind/)
  })
})
