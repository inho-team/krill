import { createServer, connect, type Server, type Socket } from 'node:net'
import { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { AdbClient, AdbError } from '../src/adb.js'

// Fake adb server: on each connection a handler answers with the smart socket protocol.
class Reader {
  buf = Buffer.alloc(0)
  private waiters: (() => void)[] = []
  constructor(readonly s: Socket) {
    s.on('data', (c) => {
      this.buf = Buffer.concat([this.buf, c])
      this.waiters.splice(0).forEach((w) => w())
    })
    s.on('close', () => this.waiters.splice(0).forEach((w) => w()))
    s.on('error', () => {})
  }
  async read(n: number): Promise<Buffer> {
    while (this.buf.length < n) {
      if (this.s.destroyed) throw new Error('closed')
      await new Promise<void>((r) => this.waiters.push(r))
    }
    const out = this.buf.subarray(0, n)
    this.buf = this.buf.subarray(n)
    return out
  }
  /** One smart socket request (4-digit hex length + body). */
  async request(): Promise<string> {
    const len = parseInt((await this.read(4)).toString(), 16)
    return (await this.read(len)).toString()
  }
}
const hex = (s: string) => Buffer.byteLength(s).toString(16).padStart(4, '0') + s

let server: Server | undefined
const sockets: Socket[] = []
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.destroy())
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()))
  server = undefined
})
async function fake(handler: (r: Reader, s: Socket) => Promise<void>): Promise<AdbClient> {
  server = createServer((s) => {
    sockets.push(s)
    handler(new Reader(s), s).catch(() => s.destroy())
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  return new AdbClient(async () => {
    const s = connect(port, '127.0.0.1')
    await new Promise<void>((a, b) => (s.once('connect', a), s.once('error', b)))
    return s as Duplex
  })
}

describe('AdbClient', () => {
  it('version parses hex', async () => {
    const c = await fake(async (r, s) => {
      expect(await r.request()).toBe('host:version')
      s.write('OKAY' + hex('0029'))
    })
    expect(await c.version()).toBe(41)
  })

  it('devices parses lines', async () => {
    const c = await fake(async (r, s) => {
      expect(await r.request()).toBe('host:devices')
      s.write('OKAY' + hex('emulator-5554\tdevice\nX\toffline\n'))
    })
    expect(await c.devices()).toEqual([
      { serial: 'emulator-5554', state: 'device' },
      { serial: 'X', state: 'offline' },
    ])
  })

  it('shell collects output until close', async () => {
    const c = await fake(async (r, s) => {
      expect(await r.request()).toBe('host:transport:emulator-5554')
      s.write('OKAY')
      expect(await r.request()).toBe('shell:echo hi')
      s.write('OKAY')
      s.write('h')
      s.end('i\n')
    })
    expect(await c.shell('emulator-5554', 'echo hi')).toBe('hi\n')
  })

  it('push sends SEND/DATA/DONE and checks OKAY', async () => {
    const seen: { path?: string; chunks: number[]; done?: boolean } = { chunks: [] }
    const c = await fake(async (r, s) => {
      await r.request()
      s.write('OKAY')
      expect(await r.request()).toBe('sync:')
      s.write('OKAY')
      for (;;) {
        const id = (await r.read(4)).toString()
        const n = (await r.read(4)).readUInt32LE()
        if (id === 'SEND') seen.path = (await r.read(n)).toString()
        else if (id === 'DATA') {
          await r.read(n)
          seen.chunks.push(n)
        } else if (id === 'DONE') {
          seen.done = true
          break
        }
      }
      s.write('OKAY' + '\0\0\0\0')
    })
    await c.push('S1', '/data/local/tmp/a.jar', new Uint8Array(70_000))
    expect(seen.path).toBe('/data/local/tmp/a.jar,33188')
    expect(seen.chunks).toEqual([65536, 70_000 - 65536])
    expect(seen.done).toBe(true)
  })

  it('push surfaces sync FAIL', async () => {
    const c = await fake(async (r, s) => {
      await r.request()
      s.write('OKAY')
      await r.request()
      s.write('OKAY')
      await r.read(4)
      await r.read(4 + 3)
      await r.read(8)
      s.write('FAIL' + Buffer.from([4, 0, 0, 0]).toString('latin1') + 'full')
    })
    await expect(c.push('S1', '/x', new Uint8Array(0))).rejects.toThrow('full')
  })

  it('FAIL surfaces message', async () => {
    const c = await fake(async (r, s) => {
      await r.request()
      s.write('FAIL0005nope!')
    })
    const err = await c.version().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AdbError)
    expect((err as AdbError).message).toBe('nope!')
    expect((err as AdbError).status).toBe('FAIL')
  })

  it('closed stream before reply gives closed status', async () => {
    const c = await fake(async (_r, s) => {
      s.end()
    })
    const err = await c.version().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AdbError)
    expect((err as AdbError).status).toBe('closed')
  })

  it('openService returns stream after transport', async () => {
    const reqs: string[] = []
    const c = await fake(async (r, s) => {
      reqs.push(await r.request())
      s.write('OKAY')
      reqs.push(await r.request())
      s.write('OKAY')
      s.write('ready')
    })
    const stream = await c.openService('S1', 'localabstract:x')
    expect(reqs).toEqual(['host:transport:S1', 'localabstract:x'])
    const got = await new Promise<string>((res) => stream.once('data', (d: Buffer) => res(d.toString())))
    expect(got).toBe('ready')
    stream.destroy()
  })

  it('avdName reads qemu prop', async () => {
    const c = await fake(async (r, s) => {
      await r.request()
      s.write('OKAY')
      expect(await r.request()).toBe('shell:getprop ro.boot.qemu.avd_name')
      s.write('OKAY')
      s.end('Pixel_8\r\n')
    })
    expect(await c.avdName('emulator-5554')).toBe('Pixel_8')
  })

  it('rejects bad serials before opening a stream', async () => {
    let opened = 0
    const c = new AdbClient(async () => {
      opened++
      throw new Error('must not be opened')
    })
    for (const bad of ['', 'a b', 'x\ny', 'a;b', '../x', 'a/b', "x'y"]) {
      await expect(c.shell(bad, 'ls')).rejects.toBeInstanceOf(AdbError)
      await expect(c.openService(bad, 'shell:ls')).rejects.toBeInstanceOf(AdbError)
      await expect(c.push(bad, '/x', new Uint8Array(1))).rejects.toBeInstanceOf(AdbError)
      await expect(c.avdName(bad)).rejects.toBeInstanceOf(AdbError)
    }
    expect(opened).toBe(0)
  })
})
