/** Packet on the daemon ↔ `krill Screen` socket: [u32 BE length (number of bytes that follow)][u8 kind][content] */
const LENGTH_BYTES = 4
const HEADER = LENGTH_BYTES + 1
/** Limit of one packet, including the 1-byte kind. */
export const MAX_WIRE_BYTES = 8 * 1024 * 1024

/** 1 is JSON, 2 is a Pitter device frame. */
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
    // Joins only once the whole packet has arrived, so a large frame in small pieces is not rejoined for every chunk.
    while (this.size >= LENGTH_BYTES) {
      const length = this.peek(LENGTH_BYTES).readUInt32BE(0)
      checkLength(length)
      if (this.size < HEADER) break
      const kind = this.peek(HEADER).readUInt8(LENGTH_BYTES)
      if (kind !== 1 && kind !== 2) throw new Error(`Unknown screen packet kind: ${kind}`)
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
  if (length < 1 || length > MAX_WIRE_BYTES) throw new Error(`Invalid screen packet length: ${length}`)
}
