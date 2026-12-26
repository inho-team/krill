import { containRect, type Size } from './device-input.js'

// Dimensions of the device frame. Values and calculations ported from orca's emulator-device-frame-layout.ts.

export type DeviceFrameKind = 'phone' | 'tablet'
export type DeviceFrame = {
  kind: DeviceFrameKind
  /** Where the image is placed. */
  screen: Size
  bezel: number
  outerRadius: number
  innerRadius: number
  /** The thickness of the phone's side buttons. Tablets have none. */
  button: number
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** If the name does not tell, decides by the screen ratio. */
export function deviceFrameKind(name: string, screen: Size): DeviceFrameKind {
  if (/ipad|tablet/i.test(name)) return 'tablet'
  if (/iphone/i.test(name)) return 'phone'
  const ratio = screen.width / screen.height
  return ratio > 0.62 && ratio < 1.62 ? 'tablet' : 'phone'
}

const measure = (screen: Size, phone: boolean) => {
  const short = Math.min(screen.width, screen.height)
  return {
    short,
    bezel: phone ? clamp(short * 0.021, 7, 15) : clamp(short * 0.026, 8, 22),
    outset: phone ? clamp(short * 0.012, 3, 7) : 0,
    button: phone ? clamp(short * 0.01, 3, 6) : 0,
  }
}

/** Fits everything in the pane, frame included. The frame thickness follows the image size, so it is measured a few times. */
export function fitDeviceFrame(box: Size, aspect: Size, kind: DeviceFrameKind): DeviceFrame {
  const phone = kind === 'phone'
  let screen: Size = containRect(box, aspect)
  for (let i = 0; i < 4; i++) {
    const m = measure(screen, phone)
    const { width, height } = containRect(
      {
        width: Math.max(1, box.width - 2 * (m.outset + m.bezel) - 0.5),
        height: Math.max(1, box.height - 2 * m.bezel - 0.5),
      },
      aspect,
    )
    screen = { width, height }
  }
  const { short, bezel, button } = measure(screen, phone)
  const outerRadius = phone ? clamp(short * 0.135, 44, 92) : clamp(short * 0.065, 24, 56)
  const innerRadius = phone ? clamp(outerRadius - bezel, 34, 82) : clamp(outerRadius - bezel * 0.7, 18, 48)
  return { kind, screen, bezel, outerRadius, innerRadius, button }
}
