/** How long to ignore presses right after the screen changes. Covers both the screen transition (280ms) and a double tap. */
export const SETTLE_MS = 700

/**
 * A gate shared by the answer and stop buttons. It keeps a finger that double-tapped the previous answer from pressing a new button in the same place.
 * Call changed when the screen changes, and drop the press if tap returns false.
 */
export class PressGate {
  private closedAt = -Infinity

  constructor(private readonly now: () => number = Date.now) {}

  changed(): void {
    this.closedAt = this.now()
  }

  /** Only checks whether pressing is allowed now (for presses that only select). */
  open(): boolean {
    const passed = this.now() - this.closedAt
    // If the device clock goes back, open the gate so it is not blocked for long.
    return passed < 0 || passed >= SETTLE_MS
  }

  /** An accepted press closes the gate too. */
  tap(): boolean {
    if (!this.open()) return false
    this.changed()
    return true
  }
}

export const gate = new PressGate()
