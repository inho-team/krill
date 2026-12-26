/** pty-bridge-v1 frame of orca-terminal-host: [u32 BE length][u8 kind][content] */
const HEADER = 5
const MAX_PAYLOAD = 16 * 1024 * 1024
const CMD_JSON = 0x01
const CMD_WRITE = 0x02
const EVT_JSON = 0x81
const EVT_DATA = 0x82

export type HostFrame = { kind: 'json'; value: unknown } | { kind: 'data'; ptyId: number; data: Buffer }

function encode(kind: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(HEADER)
  header.writeUInt32BE(payload.length, 0)
  header.writeUInt8(kind, 4)
  return Buffer.concat([header, payload])
}

export function encodeJson(command: object): Buffer {
  return encode(CMD_JSON, Buffer.from(JSON.stringify(command)))
}

export function encodeWrite(ptyId: number, data: Buffer): Buffer {
  const id = Buffer.alloc(4)
  id.writeUInt32BE(ptyId, 0)
  return encode(CMD_WRITE, Buffer.concat([id, data]))
}

export class FrameDecoder {
  private chunks: Buffer[] = []
  private size = 0

  push(chunk: Buffer): HostFrame[] {
    this.chunks.push(chunk)
    this.size += chunk.length
    const frames: HostFrame[] = []
    // Join only when the whole frame has arrived, so that a large frame arriving in small pieces is not joined again for each piece.
    while (this.size >= HEADER) {
      const head = this.peek(HEADER)
      const length = head.readUInt32BE(0)
      if (length > MAX_PAYLOAD) throw new Error(`host frame is too large: ${length}`)
      if (this.size < HEADER + length) break
      const all = this.peek(this.size)
      const payload = all.subarray(HEADER, HEADER + length)
      this.size -= HEADER + length
      this.chunks = this.size ? [all.subarray(HEADER + length)] : []
      frames.push(decode(head.readUInt8(4), payload))
    }
    return frames
  }

  private peek(bytes: number): Buffer {
    if (this.chunks[0]!.length < bytes) this.chunks = [Buffer.concat(this.chunks, this.size)]
    return this.chunks[0]!
  }
}

function decode(kind: number, payload: Buffer): HostFrame {
  if (kind === EVT_JSON) return { kind: 'json', value: JSON.parse(payload.toString('utf8')) }
  // [u32 ptyId][i32 foreground process group][bytes]
  if (kind === EVT_DATA) return { kind: 'data', ptyId: payload.readUInt32BE(0), data: payload.subarray(8) }
  throw new Error(`unknown host frame kind: 0x${kind.toString(16)}`)
}
