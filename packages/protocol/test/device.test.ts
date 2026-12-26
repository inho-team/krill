import { describe, expect, it } from 'vitest'
import { DEVICE_TEXT_MAX, DeviceInput, decodeDeviceFrame, encodeDeviceFrame } from '../src/index.js'

describe('DeviceInput', () => {
  it('accepts touches within the bounds', () => {
    expect(DeviceInput.safeParse({ type: 'touch', phase: 'begin', x: 0, y: 1 }).success).toBe(true)
  })
  it('rejects coordinates out of range', () => {
    expect(DeviceInput.safeParse({ type: 'touch', phase: 'move', x: 1.01, y: 0.5 }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'touch', phase: 'move', x: 0.5, y: -0.01 }).success).toBe(false)
  })
  it('text only up to the set length', () => {
    expect(DeviceInput.safeParse({ type: 'text', text: 'a'.repeat(DEVICE_TEXT_MAX) }).success).toBe(true)
    expect(DeviceInput.safeParse({ type: 'text', text: 'a'.repeat(DEVICE_TEXT_MAX + 1) }).success).toBe(false)
  })
  it('rejects unknown types, buttons and keys', () => {
    expect(DeviceInput.safeParse({ type: 'shake' }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'button', name: 'volume' }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'key', key: 'f1' }).success).toBe(false)
    expect(DeviceInput.safeParse({ type: 'button', name: 'lock' }).success).toBe(true)
    expect(DeviceInput.safeParse({ type: 'rotate' }).success).toBe(true)
  })
})

describe('device frames', () => {
  it('round-trips the header', () => {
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
  it('errors when shorter than 16 bytes', () => {
    expect(() => decodeDeviceFrame(new ArrayBuffer(15))).toThrow(/16/)
  })
  it('errors on an unknown kind', () => {
    const b = encodeDeviceFrame(1, 1, 1, 0, new Uint8Array())
    b[0] = 9
    expect(() => decodeDeviceFrame(b.buffer as ArrayBuffer)).toThrow(/kind/)
  })
})
