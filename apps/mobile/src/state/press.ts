/** 화면이 바뀐 직후의 누름을 버리는 시간. 화면 이동(280ms)과 두 번 누르기를 모두 덮는다. */
export const SETTLE_MS = 700

/**
 * 답하기와 정지 단추가 함께 쓰는 문. 앞 답을 두 번 누른 손가락이 그 자리에 새로 온 단추를 누르지 못하게 한다.
 * 화면이 바뀌면 changed를 부르고, 누를 때 tap이 false면 버린다.
 */
export class PressGate {
  private closedAt = -Infinity

  constructor(private readonly now: () => number = Date.now) {}

  changed(): void {
    this.closedAt = this.now()
  }

  /** 지금 눌러도 되는지만 본다(고르기만 하는 누름). */
  open(): boolean {
    const passed = this.now() - this.closedAt
    // 기기 시계가 뒤로 가면 오래 막히지 않게 연다.
    return passed < 0 || passed >= SETTLE_MS
  }

  /** 받은 누름도 문을 닫는다. */
  tap(): boolean {
    if (!this.open()) return false
    this.changed()
    return true
  }
}

export const gate = new PressGate()
