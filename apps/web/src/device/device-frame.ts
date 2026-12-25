import { containRect, type Size } from './device-input.js'

// 기기 테두리의 치수. orca emulator-device-frame-layout.ts의 값과 계산을 옮겼다.

export type DeviceFrameKind = 'phone' | 'tablet'
export type DeviceFrame = {
  kind: DeviceFrameKind
  /** 그림이 놓이는 자리. */
  screen: Size
  bezel: number
  outerRadius: number
  innerRadius: number
  /** 폰 옆 단추의 두께. 태블릿에는 없다. */
  button: number
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** 이름으로 알 수 없으면 화면 비율로 가른다. */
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

/** 칸 안에 테두리까지 들어가게 맞춘다. 테두리 두께가 그림 크기를 따르므로 몇 번 다시 잰다. */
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
