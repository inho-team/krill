import { EventEmitter } from 'node:events'

/** 폰 크기 요청·폰 입력에 쓰는 client id(orca는 페어링 단위로 보므로 표시용에 가깝다). */
export const PHONE_CLIENT_ID = 'krill-phone'

type Size = { cols: number; rows: number }
type FitResult = { mode: 'mobile-fit' | 'desktop-fit'; cols: number; rows: number }

/** 폰 화면(WebSocket 한 개)을 가리키는 키. 같은 객체면 같은 화면이다. */
export type PhoneViewer = object

export type FitEvent = {
  hostId: string
  terminalId: string
  mode: 'phone' | 'desktop'
  cols?: number
  rows?: number
  /** 폰이 떠난 뒤 복원 예정 시각(ms). */
  restoreAt?: number
}

export type PhoneFitOptions = {
  /** orca `terminal.resizeForClient`(폰 크기 또는 복원). */
  resize(hostId: string, terminalId: string, size: Size | 'restore'): Promise<FitResult>
  settings(): { keepPhoneSize: boolean; restoreMinutes: number }
  log(line: string): void
  /** 복원 지연의 1분 길이(ms). 시험에서 짧게 줄인다. 기본 60000. */
  minuteMs?: number
}

type Entry = {
  hostId: string
  terminalId: string
  viewers: Set<PhoneViewer>
  size: Size
  timer?: ReturnType<typeof setTimeout>
  restoreAt?: number
}

const key = (hostId: string, terminalId: string) => `${hostId}\u0000${terminalId}`

/**
 * 폰 크기 터미널(설계 6.4). 폰 화면이 보면 orca에 폰 크기를 요청하고,
 * 마지막 폰 화면이 떠나면 설정에 따라 N분 뒤 직접 복원한다(orca는 스스로 복원하지 않았다, B0).
 * 상태가 바뀔 때마다 'fit' 이벤트를 낸다.
 */
export class PhoneFit extends EventEmitter {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly opts: PhoneFitOptions) {
    super()
  }

  async attach(viewer: PhoneViewer, hostId: string, terminalId: string, size: Size): Promise<void> {
    const k = key(hostId, terminalId)
    let e = this.entries.get(k)
    if (!e) {
      e = { hostId, terminalId, viewers: new Set(), size }
      this.entries.set(k, e)
    }
    e.viewers.add(viewer)
    this.cancelRestore(e)
    try {
      await this.fit(e, size)
    } catch (err) {
      // 맞추지 못했으면 이 화면을 남기지 않는다(늦게 붙은 데스크톱에 가짜 폰 크기 띠가 뜨지 않게).
      e.viewers.delete(viewer)
      if (e.viewers.size === 0 && this.entries.get(k) === e) this.entries.delete(k)
      throw err
    }
  }

  isPhone(viewer: PhoneViewer, hostId: string, terminalId: string): boolean {
    return this.entries.get(key(hostId, terminalId))?.viewers.has(viewer) ?? false
  }

  /** 폰 화면 크기가 바뀌면(회전 등) 다시 맞춘다. */
  async resize(viewer: PhoneViewer, hostId: string, terminalId: string, size: Size): Promise<void> {
    const e = this.entries.get(key(hostId, terminalId))
    if (e?.viewers.has(viewer)) await this.fit(e, size)
  }

  detach(viewer: PhoneViewer, hostId: string, terminalId: string): void {
    const e = this.entries.get(key(hostId, terminalId))
    if (!e?.viewers.delete(viewer) || e.viewers.size > 0) return
    const { keepPhoneSize, restoreMinutes } = this.opts.settings()
    if (keepPhoneSize) return this.emitState(e)
    const delay = restoreMinutes * (this.opts.minuteMs ?? 60_000)
    e.restoreAt = Date.now() + delay
    e.timer = setTimeout(() => void this.restore(e.hostId, e.terminalId), delay)
    this.emitState(e)
  }

  detachAll(viewer: PhoneViewer): void {
    for (const e of this.entries.values()) if (e.viewers.has(viewer)) this.detach(viewer, e.hostId, e.terminalId)
  }

  /** 지금 폰 크기인 터미널의 상태(늦게 붙은 데스크톱 화면에 알려 줄 것). */
  state(hostId: string, terminalId: string): FitEvent | undefined {
    const e = this.entries.get(key(hostId, terminalId))
    return e ? this.event(e) : undefined
  }

  all(): FitEvent[] {
    return [...this.entries.values()].map((e) => this.event(e))
  }

  /** 바로 되돌린다(데스크톱 Restore 버튼, 복원 타이머, 서버 종료). */
  async restore(hostId: string, terminalId: string): Promise<void> {
    const k = key(hostId, terminalId)
    const e = this.entries.get(k)
    if (e) this.cancelRestore(e)
    this.entries.delete(k)
    try {
      const r = await this.opts.resize(hostId, terminalId, 'restore')
      this.emit('fit', { hostId, terminalId, mode: 'desktop', cols: r.cols, rows: r.rows } satisfies FitEvent)
    } catch (err) {
      this.opts.log(`폰 크기 복원 실패(${terminalId}): ${(err as Error).message}`)
      this.emit('fit', { hostId, terminalId, mode: 'desktop' } satisfies FitEvent)
    }
  }

  /** 서버를 끌 때 폰 크기로 남은 터미널을 모두 되돌린다. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.entries.values()].map((e) => this.restore(e.hostId, e.terminalId)))
  }

  private async fit(e: Entry, size: Size): Promise<void> {
    e.size = size
    const r = await this.opts.resize(e.hostId, e.terminalId, size)
    e.size = { cols: r.cols, rows: r.rows }
    this.emitState(e)
  }

  private cancelRestore(e: Entry): void {
    clearTimeout(e.timer)
    e.timer = undefined
    e.restoreAt = undefined
  }

  private event(e: Entry): FitEvent {
    return {
      hostId: e.hostId,
      terminalId: e.terminalId,
      mode: 'phone',
      cols: e.size.cols,
      rows: e.size.rows,
      ...(e.restoreAt !== undefined ? { restoreAt: e.restoreAt } : {}),
    }
  }

  private emitState(e: Entry): void {
    this.emit('fit', this.event(e))
  }
}
