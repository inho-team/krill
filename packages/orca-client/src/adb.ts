import type { Duplex } from 'node:stream'

/** The adb server answered FAIL, or the stream closed in the middle of a response. */
export class AdbError extends Error {
  constructor(
    message: string,
    readonly status: 'FAIL' | 'closed',
  ) {
    super(message)
    this.name = 'AdbError'
  }
}

/** The serial shape allowed in an adb request. Keeps values from orca or adb output from breaking the request string. */
const SERIAL = /^[A-Za-z0-9._:-]+$/
const SYNC_CHUNK = 64 * 1024

function checkSerial(serial: string): void {
  if (!SERIAL.test(serial)) throw new AdbError('Invalid adb serial format', 'FAIL')
}

/** Small helper that reads an exact number of bytes from a stream. Leftover bytes stay in the stream. */
class Conn {
  private waiter: (() => void) | undefined
  private ended = false
  private readonly wake = () => {
    const w = this.waiter
    this.waiter = undefined
    w?.()
  }
  private readonly onEnd = () => {
    this.ended = true
    this.wake()
  }

  constructor(readonly stream: Duplex) {
    stream.on('readable', this.wake)
    stream.on('end', this.onEnd)
    stream.on('close', this.onEnd)
    stream.on('error', this.onEnd)
  }

  /** Detaches the read helper and hands the stream to the caller (the stream keeps the leftover bytes). */
  detach(): Duplex {
    this.stream.off('readable', this.wake)
    this.stream.off('end', this.onEnd)
    this.stream.off('close', this.onEnd)
    this.stream.off('error', this.onEnd)
    return this.stream
  }

  async read(n: number): Promise<Buffer> {
    if (n === 0) return Buffer.alloc(0)
    for (;;) {
      const chunk = this.stream.read(n) as Buffer | null
      if (chunk && chunk.length === n) return chunk
      if (chunk) {
        // Returned short at the end of the stream
        throw new AdbError(`Stream ended at ${chunk.length}/${n} bytes`, 'closed')
      }
      if (this.ended || this.stream.destroyed) throw new AdbError('The adb stream is closed', 'closed')
      await new Promise<void>((r) => (this.waiter = r))
    }
  }

  /** Reads everything until the end. */
  async readAll(): Promise<Buffer> {
    const parts: Buffer[] = []
    for (;;) {
      const chunk = this.stream.read() as Buffer | null
      if (chunk) {
        parts.push(chunk)
        continue
      }
      if (this.ended || this.stream.destroyed || this.stream.readableEnded) break
      await new Promise<void>((r) => (this.waiter = r))
    }
    return Buffer.concat(parts)
  }

  write(data: Uint8Array | string): void {
    this.stream.write(data)
  }

  /** Sends with a 4-digit hex length prefix and reads OKAY/FAIL. */
  async request(payload: string): Promise<void> {
    this.write(Buffer.byteLength(payload).toString(16).padStart(4, '0') + payload)
    const status = (await this.read(4)).toString('latin1')
    if (status === 'OKAY') return
    if (status === 'FAIL') {
      const len = parseInt((await this.read(4)).toString('latin1'), 16)
      throw new AdbError((await this.read(Number.isNaN(len) ? 0 : len)).toString('utf8'), 'FAIL')
    }
    throw new AdbError(`Unknown adb response: ${JSON.stringify(status)}`, 'FAIL')
  }

  /** One response body with a 4-digit hex length prefix. */
  async readHexString(): Promise<string> {
    const len = parseInt((await this.read(4)).toString('latin1'), 16)
    if (Number.isNaN(len)) throw new AdbError('Invalid adb response length', 'FAIL')
    return (await this.read(len)).toString('utf8')
  }
}

function le32(n: number): Buffer {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

/**
 * adb smart socket client over a stream. Uses one stream (`open`) per request.
 * When used through a tunnel, pass `() => tunnel.open(5037)`.
 */
export class AdbClient {
  constructor(private readonly open: () => Promise<Duplex>) {}

  private async connect(): Promise<Conn> {
    return new Conn(await this.open())
  }

  /** Asks one host service and receives the response body. */
  private async hostQuery(cmd: string): Promise<string> {
    const c = await this.connect()
    try {
      await c.request(cmd)
      return await c.readHexString()
    } finally {
      c.stream.destroy()
    }
  }

  /** Opens a stream attached to a device (transport and service request already done). */
  private async transport(serial: string, service: string): Promise<Conn> {
    checkSerial(serial)
    const c = await this.connect()
    try {
      await c.request(`host:transport:${serial}`)
      await c.request(service)
    } catch (e) {
      c.stream.destroy()
      throw e
    }
    return c
  }

  /** adb server protocol version (`host:version`, hex). */
  async version(): Promise<number> {
    return parseInt(await this.hostQuery('host:version'), 16)
  }

  async devices(): Promise<{ serial: string; state: string }[]> {
    const text = await this.hostQuery('host:devices')
    return text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [serial = '', state = ''] = l.split('\t')
        return { serial, state }
      })
  }

  /** Runs `shell:<cmd>` and collects the output until the stream closes. */
  async shell(serial: string, cmd: string): Promise<string> {
    const c = await this.transport(serial, `shell:${cmd}`)
    try {
      return (await c.readAll()).toString('utf8')
    } finally {
      c.stream.destroy()
    }
  }

  /** Uploads one file with the sync protocol (SEND → DATA ≤64KiB → DONE → OKAY). */
  async push(serial: string, path: string, data: Uint8Array, mode = 0o100644): Promise<void> {
    const c = await this.transport(serial, 'sync:')
    try {
      const pathMode = Buffer.from(`${path},${mode}`)
      c.write(Buffer.concat([Buffer.from('SEND'), le32(pathMode.length), pathMode]))
      for (let off = 0; off < data.length; off += SYNC_CHUNK) {
        const part = data.subarray(off, off + SYNC_CHUNK)
        c.write(Buffer.concat([Buffer.from('DATA'), le32(part.length), part]))
      }
      c.write(Buffer.concat([Buffer.from('DONE'), le32(Math.floor(Date.now() / 1000))]))
      const status = (await c.read(4)).toString('latin1')
      const len = (await c.read(4)).readUInt32LE()
      if (status !== 'OKAY') {
        const msg = status === 'FAIL' ? (await c.read(len)).toString('utf8') : `Unknown sync response: ${status}`
        throw new AdbError(msg, 'FAIL')
      }
      c.write(Buffer.concat([Buffer.from('QUIT'), le32(0)]))
    } finally {
      c.stream.destroy()
    }
  }

  /** Opens a service behind the transport (`localabstract:…` and so on) and returns its stream. The caller closes it. */
  async openService(serial: string, service: string): Promise<Duplex> {
    return (await this.transport(serial, service)).detach()
  }

  /** AVD name of a running emulator. */
  async avdName(serial: string): Promise<string> {
    return (await this.shell(serial, 'getprop ro.boot.qemu.avd_name')).trim()
  }
}
