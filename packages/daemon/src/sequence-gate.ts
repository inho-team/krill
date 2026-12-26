const ESC = 0x1b
const BEL = 0x07
const CAN = 0x18
const SUB = 0x1a
/** Strings that never end (large images and so on) are held only up to this much. */
const MAX_HELD = 64 * 1024

type State = 'ground' | 'escape' | 'intermediate' | 'csi' | 'osc' | 'string' | 'utf8'

/**
 * Holds control strings and UTF-8 characters cut off at the end of a chunk until the rest arrives.
 * Keeps the screen and snapshots at a complete point, so the remaining characters do not leak into a screen attached at that moment.
 */
export class SequenceGate {
  held: Buffer = Buffer.alloc(0)
  private state: State = 'ground'
  private more = 0

  push(data: Buffer): Buffer {
    let safe = -1
    for (let i = 0; i < data.length; i++) {
      this.step(data[i]!)
      if (this.state === 'ground') safe = i
    }
    const all = this.held.length ? Buffer.concat([this.held, data]) : data
    const end = safe < 0 ? 0 : all.length - data.length + safe + 1
    if (all.length - end > MAX_HELD) {
      this.held = Buffer.alloc(0)
      return all
    }
    this.held = Buffer.from(all.subarray(end))
    return all.subarray(0, end)
  }

  private step(byte: number): void {
    if (this.state === 'utf8') {
      if ((byte & 0xc0) === 0x80) {
        if (--this.more === 0) this.state = 'ground'
        return
      }
      // Invalid character. Start over from this byte.
      this.state = 'ground'
    }
    if (byte === ESC) {
      this.state = 'escape'
      return
    }
    if (this.state !== 'ground' && (byte === CAN || byte === SUB)) {
      this.state = 'ground'
      return
    }
    switch (this.state) {
      case 'ground':
        this.more =
          byte >= 0xf0 && byte < 0xf5 ? 3 : byte >= 0xe0 && byte < 0xf0 ? 2 : byte >= 0xc2 && byte < 0xe0 ? 1 : 0
        if (this.more) this.state = 'utf8'
        return
      case 'escape':
        if (byte === 0x5b) this.state = 'csi'
        else if (byte === 0x5d) this.state = 'osc'
        else if ([0x50, 0x58, 0x5e, 0x5f].includes(byte)) this.state = 'string'
        else if (byte >= 0x20 && byte < 0x30) this.state = 'intermediate'
        else this.state = 'ground'
        return
      case 'intermediate':
        if (byte >= 0x30) this.state = 'ground'
        return
      case 'csi':
        if (byte >= 0x40 && byte < 0x7f) this.state = 'ground'
        return
      case 'osc':
        if (byte === BEL) this.state = 'ground'
    }
  }
}
