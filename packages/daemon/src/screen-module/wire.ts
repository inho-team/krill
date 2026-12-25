/** 데몬 ↔ `krill Screen` 소켓의 묶음: [u32 BE 길이(뒤따르는 바이트 수)][u8 종류][내용] */
const LENGTH_BYTES = 4
const HEADER = LENGTH_BYTES + 1
/** 종류 1바이트를 포함한 한 묶음의 한도. */
export const MAX_WIRE_BYTES = 8 * 1024 * 1024

/** 1은 JSON, 2는 Pitter 기기 프레임. */
export type WireKind = 1 | 2

export function encodeWire(kind: WireKind, body: Uint8Array): Buffer {
  const length = body.length + 1
  checkLength(length)
  const header = Buffer.alloc(HEADER)
  header.writeUInt32BE(length, 0)
  header.writeUInt8(kind, LENGTH_BYTES)
  return Buffer.concat([header, body])
}

export class WireReader {
  private chunks: Buffer[] = []
  private size = 0

  push(chunk: Buffer): { kind: WireKind; body: Buffer }[] {
    this.chunks.push(chunk)
    this.size += chunk.length
    const packets: { kind: WireKind; body: Buffer }[] = []
    // 큰 프레임이 잘게 와도 조각마다 다시 합치지 않도록, 묶음이 다 왔을 때만 합친다.
    while (this.size >= LENGTH_BYTES) {
      const length = this.peek(LENGTH_BYTES).readUInt32BE(0)
      checkLength(length)
      if (this.size < HEADER) break
      const kind = this.peek(HEADER).readUInt8(LENGTH_BYTES)
      if (kind !== 1 && kind !== 2) throw new Error(`모르는 화면 묶음 종류: ${kind}`)
      const end = LENGTH_BYTES + length
      if (this.size < end) break
      const all = this.peek(this.size)
      packets.push({ kind, body: all.subarray(HEADER, end) })
      this.size -= end
      this.chunks = this.size ? [all.subarray(end)] : []
    }
    return packets
  }

  private peek(bytes: number): Buffer {
    if (this.chunks[0]!.length < bytes) this.chunks = [Buffer.concat(this.chunks, this.size)]
    return this.chunks[0]!
  }
}

function checkLength(length: number): void {
  if (length < 1 || length > MAX_WIRE_BYTES) throw new Error(`화면 묶음의 길이가 잘못됐다: ${length}`)
}
