/** Limit on what is buffered when the MJPEG parser cannot find a boundary. */
const MJPEG_BUFFER_LIMIT = 16 * 1024 * 1024

/** Reads the width and height from the JPEG SOF marker. undefined if not found. */
export function jpegSize(b: Buffer): { width: number; height: number } | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined
  let i = 2
  while (i + 9 <= b.length) {
    if (b[i] !== 0xff) return undefined
    const m = b[i + 1]!
    if (m === 0xff) {
      i++
      continue
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
      i += 2
      continue
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
    i += 2 + b.readUInt16BE(i + 2)
  }
  return undefined
}

/** Cuts a multipart/x-mixed-replace body into JPEGs: by Content-Length if present, otherwise up to the next boundary. */
export class MjpegParser {
  private buf: Buffer = Buffer.alloc(0)
  /** The length while reading a body (-1 means up to the next boundary). */
  private need: number | undefined
  private readonly delim: Buffer
  private readonly nextDelim: Buffer

  constructor(
    boundary: string,
    private readonly onFrame: (jpeg: Buffer) => void,
  ) {
    const d = boundary.startsWith('--') ? boundary : `--${boundary}`
    this.delim = Buffer.from(d)
    this.nextDelim = Buffer.from(`\r\n${d}`)
  }

  push(chunk: Buffer): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    for (;;) {
      if (this.need === undefined) {
        const start = this.buf.indexOf(this.delim)
        if (start < 0) {
          this.buf = this.buf.subarray(Math.max(0, this.buf.length - this.delim.length))
          break
        }
        const headEnd = this.buf.indexOf('\r\n\r\n', start)
        if (headEnd < 0) {
          this.buf = this.buf.subarray(start)
          break
        }
        const headers = this.buf.subarray(start + this.delim.length, headEnd).toString('latin1')
        const len = /content-length:\s*(\d+)/i.exec(headers)?.[1]
        this.need = len === undefined ? -1 : Number(len)
        this.buf = this.buf.subarray(headEnd + 4)
      }
      if (this.need >= 0) {
        if (this.buf.length < this.need) break
        this.onFrame(Buffer.from(this.buf.subarray(0, this.need)))
        this.buf = this.buf.subarray(this.need)
      } else {
        const next = this.buf.indexOf(this.nextDelim)
        if (next < 0) break
        this.onFrame(Buffer.from(this.buf.subarray(0, next)))
        this.buf = this.buf.subarray(next + 2)
      }
      this.need = undefined
    }
    if (this.buf.length > MJPEG_BUFFER_LIMIT) {
      this.buf = Buffer.alloc(0)
      this.need = undefined
    }
  }
}
