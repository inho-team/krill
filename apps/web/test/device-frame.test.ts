import { expect, test } from 'vitest'
import { deviceFrameKind, fitDeviceFrame } from '../src/device/device-frame.js'

test('tells phones from tablets by name and screen ratio', () => {
  const [tall, wide] = [
    { width: 1206, height: 2622 },
    { width: 1640, height: 2360 },
  ]
  expect(deviceFrameKind('iPad mini', tall)).toBe('tablet')
  expect(deviceFrameKind('iPhone 17', wide)).toBe('phone')
  expect(deviceFrameKind('Pixel_9', tall)).toBe('phone')
  expect(deviceFrameKind('Pixel_C', wide)).toBe('tablet')
})

test('the frame and side buttons fit inside the pane too', () => {
  for (const box of [
    { width: 300, height: 900 },
    { width: 1400, height: 700 },
    { width: 160, height: 200 },
  ])
    for (const kind of ['phone', 'tablet'] as const) {
      const aspect = kind === 'phone' ? { width: 9, height: 19.5 } : { width: 3, height: 4 }
      const f = fitDeviceFrame(box, aspect, kind)
      expect(f.screen.width / f.screen.height).toBeCloseTo(aspect.width / aspect.height, 3)
      expect(f.screen.width + 2 * (f.bezel + f.button)).toBeLessThanOrEqual(box.width)
      expect(f.screen.height + 2 * f.bezel).toBeLessThanOrEqual(box.height)
      expect(f.button > 0).toBe(kind === 'phone')
    }
})
