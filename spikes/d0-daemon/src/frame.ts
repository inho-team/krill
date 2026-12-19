/** orca-terminal-host의 pty-bridge-v1 프레임: [u32 BE 길이][u8 종류][내용] */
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
    // 큰 프레임이 잘게 와도 조각마다 다시 합치지 않도록, 프레임이 다 왔을 때만 합친다.
    while (this.size >= HEADER) {
      const head = this.peek(HEADER)
      const length = head.readUInt32BE(0)
      if (length > MAX_PAYLOAD) throw new Error(`호스트 프레임이 너무 크다: ${length}`)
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
  // [u32 ptyId][i32 전경 프로세스 그룹][바이트]
  if (kind === EVT_DATA) return { kind: 'data', ptyId: payload.readUInt32BE(0), data: payload.subarray(8) }
  throw new Error(`모르는 호스트 프레임 종류: 0x${kind.toString(16)}`)
}
