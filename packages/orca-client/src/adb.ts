import type { Duplex } from 'node:stream'

/** adb 서버가 FAIL로 답했거나 응답 도중 스트림이 닫혔을 때. */
export class AdbError extends Error {
  constructor(
    message: string,
    readonly status: 'FAIL' | 'closed',
  ) {
    super(message)
    this.name = 'AdbError'
  }
}

/** adb 요청에 넣을 수 있는 serial 모양. orca·adb 출력에서 온 값이 요청 문자열을 깨지 못하게 한다. */
const SERIAL = /^[A-Za-z0-9._:-]+$/
const SYNC_CHUNK = 64 * 1024

function checkSerial(serial: string): void {
  if (!SERIAL.test(serial)) throw new AdbError('adb serial 형식이 올바르지 않다', 'FAIL')
}

/** 스트림에서 정확한 바이트 수를 읽는 작은 도우미. 남은 바이트는 스트림 안에 그대로 둔다. */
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

  /** 읽기 도우미를 떼어 스트림을 호출자에게 넘긴다(남은 바이트는 스트림이 가진다). */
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
        // 끝에서 모자란 채로 돌려준 경우
        throw new AdbError(`스트림이 ${chunk.length}/${n}바이트에서 끝났다`, 'closed')
      }
      if (this.ended || this.stream.destroyed) throw new AdbError('adb 스트림이 닫혔다', 'closed')
      await new Promise<void>((r) => (this.waiter = r))
    }
  }

  /** 끝날 때까지 모두 읽는다. */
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

  /** 4자리 16진 길이를 붙여 보내고 OKAY/FAIL을 읽는다. */
  async request(payload: string): Promise<void> {
    this.write(Buffer.byteLength(payload).toString(16).padStart(4, '0') + payload)
    const status = (await this.read(4)).toString('latin1')
    if (status === 'OKAY') return
    if (status === 'FAIL') {
      const len = parseInt((await this.read(4)).toString('latin1'), 16)
      throw new AdbError((await this.read(Number.isNaN(len) ? 0 : len)).toString('utf8'), 'FAIL')
    }
    throw new AdbError(`알 수 없는 adb 응답: ${JSON.stringify(status)}`, 'FAIL')
  }

  /** 4자리 16진 길이가 붙은 응답 본문 하나. */
  async readHexString(): Promise<string> {
    const len = parseInt((await this.read(4)).toString('latin1'), 16)
    if (Number.isNaN(len)) throw new AdbError('adb 응답 길이가 올바르지 않다', 'FAIL')
    return (await this.read(len)).toString('utf8')
  }
}

function le32(n: number): Buffer {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

/**
 * 스트림 위 adb 스마트 소켓 클라이언트. 요청 하나에 스트림 하나(`open`)를 쓴다.
 * 터널로 쓸 때는 `() => tunnel.open(5037)`을 넘긴다.
 */
export class AdbClient {
  constructor(private readonly open: () => Promise<Duplex>) {}

  private async connect(): Promise<Conn> {
    return new Conn(await this.open())
  }

  /** 호스트 서비스 하나를 묻고 응답 본문을 받는다. */
  private async hostQuery(cmd: string): Promise<string> {
    const c = await this.connect()
    try {
      await c.request(cmd)
      return await c.readHexString()
    } finally {
      c.stream.destroy()
    }
  }

  /** 기기에 붙은 스트림(transport + 서비스 요청까지 끝난 상태)을 연다. */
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

  /** adb 서버 프로토콜 버전(`host:version`, 16진). */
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

  /** `shell:<cmd>`를 실행해 스트림이 닫힐 때까지의 출력을 모은다. */
  async shell(serial: string, cmd: string): Promise<string> {
    const c = await this.transport(serial, `shell:${cmd}`)
    try {
      return (await c.readAll()).toString('utf8')
    } finally {
      c.stream.destroy()
    }
  }

  /** sync 프로토콜로 파일 하나를 올린다(SEND → DATA ≤64KiB → DONE → OKAY). */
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
        const msg = status === 'FAIL' ? (await c.read(len)).toString('utf8') : `알 수 없는 sync 응답: ${status}`
        throw new AdbError(msg, 'FAIL')
      }
      c.write(Buffer.concat([Buffer.from('QUIT'), le32(0)]))
    } finally {
      c.stream.destroy()
    }
  }

  /** transport 뒤 서비스(`localabstract:…` 등)를 열고 그 스트림을 돌려준다. 닫기는 호출자 몫. */
  async openService(serial: string, service: string): Promise<Duplex> {
    return (await this.transport(serial, service)).detach()
  }

  /** 켜진 에뮬레이터의 AVD 이름. */
  async avdName(serial: string): Promise<string> {
    return (await this.shell(serial, 'getprop ro.boot.qemu.avd_name')).trim()
  }
}
