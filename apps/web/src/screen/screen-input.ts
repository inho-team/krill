import type { ScreenInput } from '@pitter/protocol'

export type KeyLike = Pick<KeyboardEvent, 'code' | 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>
export type PointerLike = Pick<PointerEvent, 'clientX' | 'clientY' | 'buttons' | 'timeStamp'>
export type WheelLike = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>
export type BoxLike = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

/** The toolbar's shortcut buttons. Pressed in order and released in reverse. */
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

/** Computes the modifier bits from the shortcut's codes alone. */
function modBit(code: string): number {
  if (code.startsWith('Shift')) return 1
  if (code.startsWith('Control')) return 2
  if (code.startsWith('Alt')) return 4
  if (code.startsWith('Meta')) return 8
  return 0
}

/** Turns keyboard events into input by key position (code). Remembers pressed keys so all can be released at any time. */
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
    // Mac browsers do not report letter keys released while Cmd is held. They are released together with Cmd.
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

  /** Sends a key combination with one button. Computed only from the listed codes, regardless of keys the user is holding. */
  press(codes: string[], inputSwitch = false): void {
    this.finishShortcut()
    // Input switching sends the Space event with a Ctrl flag. Sending a separate Ctrl release
    // sometimes makes the remote Mac switch its input source twice.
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

  /** Releases every pressed key and button. Always sent, since the remote may be holding something unknown here. */
  release(): void {
    if (this.shortcut) clearTimeout(this.shortcut.timer)
    this.shortcut = undefined
    this.pressed.clear()
    this.send({ type: 'release' })
  }

  /** CapsLock is not sent but turned into Ctrl+Space (Korean/English switch). On Mac, one event arrives both when turning it on and off. */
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

/** Turns pointer and wheel events into input with 0..1 coordinates. */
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

  /** Counts and sends presses. Presses of the same button within 500ms and 5px count up to 3. */
  down(e: PointerLike, box: BoxLike): void {
    const near =
      Math.hypot(e.clientX - this.click.x, e.clientY - this.click.y) < CLICK_PX &&
      e.timeStamp - this.click.time < CLICK_MS
    const count = near && e.buttons === this.click.buttons ? (this.click.count % 3) + 1 : 1
    this.click = { count, time: e.timeStamp, x: e.clientX, y: e.clientY, buttons: e.buttons }
    this.move(e, box)
  }

  /** Converts at 16px per line and 400px per page, and accumulates amounts under 1px per axis. */
  wheel(e: WheelLike): void {
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
    const dx = this.take('x', e.deltaX * unit)
    const dy = this.take('y', e.deltaY * unit)
    if (dx === 0 && dy === 0) return
    this.send({ type: 'wheel', dx, dy })
  }

  /** Adds to the remainder and takes out only whole pixels. A change of direction discards that axis's remainder. */
  private take(axis: 'x' | 'y', delta: number): number {
    const before = this.rest[axis]
    const total = (Math.sign(before) * Math.sign(delta) < 0 ? 0 : before) + delta
    // Keeps a floating-point error such as 0.9999… from losing a pixel.
    const whole = Math.trunc(total + Math.sign(total) * 1e-9)
    this.rest[axis] = total - whole
    return clamp(whole, -WHEEL_MAX, WHEEL_MAX) || 0
  }
}

function ratio(offset: number, size: number): number {
  return size > 0 ? clamp(offset / size, 0, 1) : 0
}
