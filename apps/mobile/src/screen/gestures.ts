/** 손가락 하나. 좌표는 페이지 기준 px다. */
export type Touch = { id: number; x: number; y: number }
export type Box = { left: number; top: number; width: number; height: number }
/** 지금 보이는 모양: 배율과, 화면 가운데에서 옮긴 거리(px). */
export type View = { scale: number; x: number; y: number }

/** 손짓이 만든 일. 좌표는 페이지 기준 px이고, 컴퓨터 화면의 비율로는 쓰는 쪽이 바꾼다. */
export type Act =
  /** 그 자리로 옮기고 단추를 누르거나 뗀다. count는 잇달아 누른 횟수(1–3)다. */
  | { kind: 'pointer'; x: number; y: number; buttons: 0 | 1 | 2; count: number }
  | { kind: 'wheel'; dx: number; dy: number }
  | { kind: 'view'; view: View }

export const FIT: View = { scale: 1, x: 0, y: 0 }
const MAX_SCALE = 6
/** 이만큼 움직이기 전에는 누르기다. */
const SLOP = 10
const LONG_MS = 500
/** 잇달아 누른 것으로 치는 시간과 거리. 손가락은 마우스보다 덜 정확하다. */
const AGAIN_MS = 500
const AGAIN_PX = 28
/** 두 손가락이 이만큼 움직이면 확대인지 스크롤인지 정한다. */
const DECIDE = 12
/** 손가락 1px에 넘기는 휠 px. */
const WHEEL = 2.5

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const dist = (a: Touch, b: Touch) => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Touch, b: Touch) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** 화면이 자리 밖으로 나가지 않게 옮긴 거리를 맞춘다. */
export function clampView(v: View, stage: { width: number; height: number }): View {
  const scale = clamp(v.scale, 1, MAX_SCALE)
  const mx = (stage.width * (scale - 1)) / 2
  const my = (stage.height * (scale - 1)) / 2
  return { scale, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) }
}

type State =
  | { kind: 'idle' }
  /** 한 손가락을 댔다. 아직 누르기인지 끌기인지 모른다. */
  | { kind: 'press'; id: number; x: number; y: number; at: number }
  | { kind: 'drag'; id: number; x: number; y: number }
  /** 두 손가락. mode는 움직임을 보고 정한다. */
  | {
      kind: 'two'
      a: Touch
      b: Touch
      at: number
      mode?: 'zoom' | 'scroll'
      from: View
      last: { x: number; y: number }
    }
  /** 이 손짓은 끝났다. 손가락을 모두 뗄 때까지 아무것도 하지 않는다. */
  | { kind: 'spent' }

/**
 * 손가락 움직임을 컴퓨터 조작으로 바꾼다.
 * 한 손가락: 누르면 클릭, 끌면 끌기, 길게 누르면 오른쪽 클릭. 두 손가락: 나란히 밀면 스크롤, 벌리면 확대(그대로 밀면 옮기기), 함께 톡 치면 오른쪽 클릭.
 * 시계는 밖에서 준다: 길게 누르기는 tick을 불러야 알아챈다.
 */
export class Gestures {
  private state: State = { kind: 'idle' }
  private view: View = FIT
  private click = { count: 0, at: -Infinity, x: 0, y: 0, buttons: 0 }

  constructor(private stage: { width: number; height: number }) {}

  resize(stage: { width: number; height: number }): Act[] {
    this.stage = stage
    return this.setView(this.view)
  }

  fit(): Act[] {
    return this.setView(FIT)
  }

  /** 길게 누르기를 알아챌 때. 없으면 undefined다. */
  get longAt(): number | undefined {
    return this.state.kind === 'press' ? this.state.at + LONG_MS : undefined
  }

  /** 조작을 그만둔다. 끌던 것은 그 자리에서 뗀다. */
  cancel(): Act[] {
    const s = this.state
    this.state = { kind: 'idle' }
    return s.kind === 'drag' ? [{ kind: 'pointer', x: s.x, y: s.y, buttons: 0, count: 1 }] : []
  }

  /** 닿아 있는 손가락이 바뀔 때마다 부른다(대기, 움직임, 뗌 모두). */
  touch(touches: Touch[], now: number): Act[] {
    const s = this.state
    if (touches.length === 0) return this.lifted(now)
    if (s.kind === 'spent') return []
    if (touches.length >= 2) {
      const [a, b] = touches as [Touch, Touch]
      if (s.kind !== 'two') {
        // 끌던 중에 손가락이 더 닿으면 끌기를 끝낸다.
        const out = this.cancel()
        this.state = { kind: 'two', a, b, at: now, from: this.view, last: mid(a, b) }
        return out
      }
      return this.two(s, a, b)
    }
    const one = touches[0]!
    if (s.kind === 'two') {
      // 한 손가락만 남으면 이 손짓은 끝이다. 남은 손가락으로 끌지 않는다.
      this.state = { kind: 'spent' }
      return []
    }
    if (s.kind === 'idle') {
      this.state = { kind: 'press', id: one.id, x: one.x, y: one.y, at: now }
      return []
    }
    if (s.kind === 'press') {
      if (Math.hypot(one.x - s.x, one.y - s.y) < SLOP) return []
      this.state = { kind: 'drag', id: one.id, x: one.x, y: one.y }
      // 처음 닿은 자리에서 눌러 지금 자리까지 끈다.
      return [
        { kind: 'pointer', x: s.x, y: s.y, buttons: 0, count: 1 },
        { kind: 'pointer', x: s.x, y: s.y, buttons: 1, count: 1 },
        { kind: 'pointer', x: one.x, y: one.y, buttons: 1, count: 1 },
      ]
    }
    this.state = { kind: 'drag', id: one.id, x: one.x, y: one.y }
    return [{ kind: 'pointer', x: one.x, y: one.y, buttons: 1, count: 1 }]
  }

  /** 시간이 흘렀다. 움직이지 않고 오래 누르고 있으면 오른쪽 클릭이다. */
  tick(now: number): Act[] {
    const s = this.state
    if (s.kind !== 'press' || now < s.at + LONG_MS) return []
    this.state = { kind: 'spent' }
    return this.press(s.x, s.y, 2, now)
  }

  private lifted(now: number): Act[] {
    const s = this.state
    this.state = { kind: 'idle' }
    if (s.kind === 'press') return this.press(s.x, s.y, 1, now)
    if (s.kind === 'drag') return [{ kind: 'pointer', x: s.x, y: s.y, buttons: 0, count: 1 }]
    // 두 손가락으로 톡 쳤다.
    if (s.kind === 'two' && !s.mode && now - s.at < LONG_MS) return this.press(s.last.x, s.last.y, 2, now)
    return []
  }

  /** 그 자리를 한 번 누른다. 같은 자리를 잇달아 누르면 횟수가 는다. */
  private press(x: number, y: number, buttons: 1 | 2, now: number): Act[] {
    const c = this.click
    const again = buttons === c.buttons && now - c.at < AGAIN_MS && Math.hypot(x - c.x, y - c.y) < AGAIN_PX
    const count = again ? (c.count % 3) + 1 : 1
    this.click = { count, at: now, x, y, buttons }
    return [
      { kind: 'pointer', x, y, buttons: 0, count },
      { kind: 'pointer', x, y, buttons, count },
      { kind: 'pointer', x, y, buttons: 0, count },
    ]
  }

  private two(s: State & { kind: 'two' }, a: Touch, b: Touch): Act[] {
    const at = mid(a, b)
    const start = mid(s.a, s.b)
    const spread = dist(a, b) - dist(s.a, s.b)
    const moved = Math.hypot(at.x - start.x, at.y - start.y)
    if (!s.mode) {
      if (Math.abs(spread) < DECIDE && moved < DECIDE) return []
      s.mode = Math.abs(spread) > moved ? 'zoom' : 'scroll'
      s.last = at
      if (s.mode === 'scroll') return []
    }
    if (s.mode === 'scroll') {
      // 손가락을 위로 밀면 내용이 위로 간다(휠은 아래로).
      const act: Act = { kind: 'wheel', dx: (s.last.x - at.x) * WHEEL, dy: (s.last.y - at.y) * WHEEL }
      s.last = at
      return act.dx === 0 && act.dy === 0 ? [] : [act]
    }
    // 처음 두 손가락 사이에 있던 곳이 지금 두 손가락 사이에 오게 한다.
    const scale = clamp((s.from.scale * dist(a, b)) / Math.max(dist(s.a, s.b), 1), 1, MAX_SCALE)
    const cx = this.stage.width / 2
    const cy = this.stage.height / 2
    const k = scale / s.from.scale
    return this.setView({
      scale,
      x: at.x - cx - (start.x - cx - s.from.x) * k,
      y: at.y - cy - (start.y - cy - s.from.y) * k,
    })
  }

  private setView(v: View): Act[] {
    const next = clampView(v, this.stage)
    const same = next.scale === this.view.scale && next.x === this.view.x && next.y === this.view.y
    this.view = next
    return same ? [] : [{ kind: 'view', view: next }]
  }
}
