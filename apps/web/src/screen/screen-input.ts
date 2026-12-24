import type { ScreenInput } from '@pitter/protocol'

export type KeyLike = Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>
export type PointerLike = Pick<PointerEvent, 'clientX' | 'clientY' | 'buttons' | 'timeStamp'>
export type WheelLike = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>
export type BoxLike = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

/** 도구 막대의 단축키 단추. 차례로 누르고 거꾸로 뗀다. */
export const SHORTCUTS: { id: 'hangul' | 'switchApp' | 'spotlight' | 'missionControl'; codes: string[] }[] = [
  { id: 'hangul', codes: ['ControlLeft', 'Space'] },
  { id: 'switchApp', codes: ['MetaLeft', 'Tab'] },
  { id: 'spotlight', codes: ['MetaLeft', 'Space'] },
  { id: 'missionControl', codes: ['ControlLeft', 'ArrowUp'] },
]

const CODE_MAX = 32
const MODIFIER_CODE = /^(Shift|Control|Alt|Meta)/

/** 1 Shift, 2 Ctrl, 4 Alt, 8 Cmd */
function modsOf(e: Pick<KeyLike, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>): number {
  return (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0)
}

/** 단축키 목록의 코드만으로 수정 키 비트를 계산한다. */
function modBit(code: string): number {
  if (code.startsWith('Shift')) return 1
  if (code.startsWith('Control')) return 2
  if (code.startsWith('Alt')) return 4
  if (code.startsWith('Meta')) return 8
  return 0
}

/** 키보드 이벤트를 키 위치(code) 기준 입력으로 바꾼다. 눌린 키를 기억해 언제든 모두 뗄 수 있다. */
export class ScreenKeys {
  private shortcut: { remaining: (() => void)[]; timer: ReturnType<typeof setTimeout> } | undefined
  private pressed = new Set<string>()

  constructor(
    private send: (i: ScreenInput) => void,
    private mac: boolean,
  ) {}

  down(e: KeyLike): void {
    if (this.shortcut) {
      this.shortcut.remaining.push(() => this.down(e))
      return
    }
    if (e.code === 'CapsLock') return this.capsLock(true)
    if (!valid(e.code)) return
    this.pressed.add(e.code)
    this.key(e.code, true, modsOf(e))
  }

  up(e: KeyLike): void {
    if (this.shortcut) {
      this.shortcut.remaining.push(() => this.up(e))
      return
    }
    if (e.code === 'CapsLock') return this.capsLock(false)
    if (!valid(e.code)) return
    // 맥 브라우저는 Cmd를 누른 동안 뗀 글자 키를 알리지 않는다. Cmd를 뗄 때 함께 뗀다.
    if (this.mac && e.key === 'Meta') {
      for (const code of this.pressed) {
        if (MODIFIER_CODE.test(code)) continue
        this.pressed.delete(code)
        this.key(code, false, modsOf(e))
      }
    }
    this.pressed.delete(e.code)
    this.key(e.code, false, modsOf(e))
  }

  /** 단추 하나로 조합키를 보낸다. 사용자가 실제로 누르고 있는 키와 상관없이 목록의 코드로만 계산한다. */
  press(codes: string[], inputSwitch = false): void {
    this.finishShortcut()
    // 입력 전환은 Space 이벤트에 Ctrl 표시를 실어 보낸다. 별도 Ctrl 해제 신호를 보내면
    // Mac mini에서 입력 소스가 두 번 바뀌기도 한다.
    if (inputSwitch) {
      this.key('Space', true, 2)
      this.key('Space', false, 0)
      this.shortcut = { remaining: [], timer: setTimeout(() => this.finishShortcut(), 210) }
      return
    }
    codes.forEach((code, i) => this.key(code, true, bits(codes.slice(0, i + 1))))
    for (let i = codes.length - 1; i >= 0; i--) {
      this.key(codes[i]!, false, bits(codes.slice(0, i)))
    }
  }

  finishShortcut(): void {
    if (!this.shortcut) return
    const { timer, remaining } = this.shortcut
    this.shortcut = undefined
    clearTimeout(timer)
    for (const send of remaining) send()
  }

  /** 눌린 키와 버튼을 모두 뗀다. 눌린 것을 모르더라도 원격이 잡고 있을 수 있어 늘 보낸다. */
  release(): void {
    if (this.shortcut) clearTimeout(this.shortcut.timer)
    this.shortcut = undefined
    this.pressed.clear()
    this.send({ type: 'release' })
  }

  /** CapsLock은 보내지 않고 Ctrl+Space(한/영 전환)로 바꾼다. 맥은 켤 때와 끌 때 모두 이벤트가 하나씩 온다. */
  private capsLock(isDown: boolean): void {
    if (isDown || this.mac) this.press(['ControlLeft', 'Space'])
  }

  private key(code: string, down: boolean, mods: number): void {
    this.send({ type: 'key', code, down, mods })
  }
}

function valid(code: string): boolean {
  return code.length > 0 && code.length <= CODE_MAX
}

function bits(codes: string[]): number {
  return codes.reduce((m, c) => m | modBit(c), 0)
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

const CLICK_MS = 500
const CLICK_PX = 5
const WHEEL_MAX = 2000

/** 포인터와 휠 이벤트를 0..1 좌표 입력으로 바꾼다. */
export class ScreenPointer {
  private click = { count: 1, time: -Infinity, x: 0, y: 0, buttons: 0 }
  private rest = { x: 0, y: 0 }

  constructor(private send: (i: ScreenInput) => void) {}

  move(e: PointerLike, box: BoxLike): void {
    this.send({
      type: 'pointer',
      x: ratio(e.clientX - box.left, box.width),
      y: ratio(e.clientY - box.top, box.height),
      buttons: e.buttons & 3,
      clicks: this.click.count,
    })
  }

  /** 누르기를 세고 보낸다. 500ms, 5px 안에서 같은 단추로 누르면 3까지 센다. */
  down(e: PointerLike, box: BoxLike): void {
    const near =
      Math.hypot(e.clientX - this.click.x, e.clientY - this.click.y) < CLICK_PX &&
      e.timeStamp - this.click.time < CLICK_MS
    const count = near && e.buttons === this.click.buttons ? (this.click.count % 3) + 1 : 1
    this.click = { count, time: e.timeStamp, x: e.clientX, y: e.clientY, buttons: e.buttons }
    this.move(e, box)
  }

  /** 줄 16px, 쪽 400px로 바꾸고 1px 미만은 축마다 모았다가 보낸다. */
  wheel(e: WheelLike): void {
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
    const dx = this.take('x', e.deltaX * unit)
    const dy = this.take('y', e.deltaY * unit)
    if (dx === 0 && dy === 0) return
    this.send({ type: 'wheel', dx, dy })
  }

  /** 나머지에 더해 정수 픽셀만 꺼낸다. 방향이 바뀌면 그 축의 나머지를 버린다. */
  private take(axis: 'x' | 'y', delta: number): number {
    const before = this.rest[axis]
    const total = (Math.sign(before) * Math.sign(delta) < 0 ? 0 : before) + delta
    // 부동소수 오차로 0.9999…가 되어 한 픽셀을 놓치지 않게 한다.
    const whole = Math.trunc(total + Math.sign(total) * 1e-9)
    this.rest[axis] = total - whole
    return clamp(whole, -WHEEL_MAX, WHEEL_MAX) || 0
  }
}

function ratio(offset: number, size: number): number {
  return size > 0 ? clamp(offset / size, 0, 1) : 0
}
