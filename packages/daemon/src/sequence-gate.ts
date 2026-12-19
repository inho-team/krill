const ESC = 0x1b
const BEL = 0x07
const CAN = 0x18
const SUB = 0x1a
/** 끝나지 않는 문자열(큰 그림 등)은 이만큼만 붙든다. */
const MAX_HELD = 64 * 1024

type State = 'ground' | 'escape' | 'intermediate' | 'csi' | 'osc' | 'string' | 'utf8'

/**
 * 조각 끝에서 잘린 제어 문자열과 UTF-8 글자를 나머지가 올 때까지 붙든다.
 * 화면과 스냅샷이 늘 완성된 데까지만 담게 해서, 그 순간 붙은 화면에 나머지 글자가 새지 않게 한다.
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
      // 잘못된 글자다. 이 바이트부터 새로 본다.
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
