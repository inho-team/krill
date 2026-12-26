import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SCRCPY_JAR_SHA256, defaultScrcpyJarPath, startScrcpy, type ScrcpyAdb } from '../src/scrcpy.js'

const DEVICE_JAR = '/data/local/tmp/krill-scrcpy-server-v2.4.jar'

/** Stream for tests: feed puts bytes on the read side, and writes collect in written. */
function fakeStream() {
  const written: Buffer[] = []
  const stream = new Duplex({
    read() {},
    write(chunk: Buffer, _enc, cb) {
      written.push(Buffer.from(chunk))
      cb()
    },
  })
  return { stream, written, feed: (b: Buffer) => stream.push(b) }
}

function packet(flags: 'config' | 'key' | 'delta', ptsUs: number, data: number[]): Buffer {
  const head = Buffer.alloc(12)
  let meta = BigInt(ptsUs)
  if (flags === 'config') meta |= 1n << 63n
  if (flags === 'key') meta |= 1n << 62n
  head.writeBigUInt64BE(meta, 0)
  head.writeUInt32BE(data.length, 8)
  return Buffer.concat([head, Buffer.from(data)])
}

function metaBytes(w: number, h: number): Buffer {
  const name = Buffer.alloc(64)
  name.write('krill-test')
  const codec = Buffer.alloc(12)
  codec.write('h264', 0, 'latin1')
  codec.writeUInt32BE(w, 4)
  codec.writeUInt32BE(h, 8)
  return Buffer.concat([Buffer.from([0]), name, codec])
}

function fakeAdb(opts: { deviceHash?: string; failFirstOpens?: number; stream?: Buffer[]; config?: string } = {}) {
  const log = {
    shells: [] as string[],
    pushes: [] as { serial: string; path: string; size: number }[],
    services: [] as string[],
  }
  const server = fakeStream()
  const video = fakeStream()
  const control = fakeStream()
  let abstractOpens = 0
  let failures = opts.failFirstOpens ?? 0
  const adb: ScrcpyAdb = {
    async shell(_serial, cmd) {
      log.shells.push(cmd)
      return cmd.startsWith('sha256sum') ? `${opts.deviceHash ?? ''}  ${DEVICE_JAR}\n` : (opts.config ?? '')
    },
    async push(serial, path, data) {
      log.pushes.push({ serial, path, size: data.length })
    },
    async openService(_serial, service) {
      log.services.push(service)
      if (service.startsWith('shell:')) return server.stream
      if (failures > 0) {
        failures--
        throw new Error('the server is not listening yet')
      }
      abstractOpens++
      if (abstractOpens === 1) {
        // Only the first socket gets the dummy byte + name + codec meta.
        setImmediate(() => {
          if (opts.stream) return opts.stream.forEach((c) => video.feed(c))
          video.feed(metaBytes(576, 1280))
          video.feed(packet('config', 0, [0, 0, 0, 1, 0x67]))
          video.feed(packet('key', 1000, [1, 2, 3]))
          video.feed(packet('delta', 34000, [4, 5]))
        })
        return video.stream
      }
      return control.stream
    },
  }
  return { adb, log, server, video, control }
}

const OPTS = { maxSize: 1024, bitRate: 4_000_000 }

describe('startScrcpy', () => {
  it('pushes jar when device hash differs', async () => {
    const f = fakeAdb({ deviceHash: 'deadbeef' })
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    expect(f.log.pushes).toHaveLength(1)
    expect(f.log.pushes[0]).toMatchObject({ serial: 'emulator-5554', path: DEVICE_JAR })
    expect(f.log.pushes[0]!.size).toBeGreaterThan(10_000)
    s.close()
  })

  it('reads jar from given path and checks its hash', async () => {
    // A bundled app (desktop) has no vendor folder, so the jar path is passed separately.
    const dir = mkdtempSync(join(tmpdir(), 'krill-scrcpy-jar-'))
    try {
      const good = join(dir, 'good.jar')
      copyFileSync(fileURLToPath(new URL('../vendor/scrcpy-server-v2.4', import.meta.url)), good)
      const f = fakeAdb({ deviceHash: 'deadbeef' })
      const s = await startScrcpy(f.adb, 'emulator-5554', { ...OPTS, jarPath: good })
      expect(f.log.pushes[0]!.size).toBe(69007)
      s.close()
      const bad = join(dir, 'bad.jar')
      writeFileSync(bad, 'not a jar')
      await expect(startScrcpy(fakeAdb().adb, 'emulator-5554', { ...OPTS, jarPath: bad })).rejects.toThrow(/sha256/)
      await expect(
        startScrcpy(fakeAdb().adb, 'emulator-5554', { ...OPTS, jarPath: join(dir, 'missing.jar') }),
      ).rejects.toThrow(/ENOENT/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('default jar path is the vendor file', () => {
    expect(defaultScrcpyJarPath()).toBe(fileURLToPath(new URL('../vendor/scrcpy-server-v2.4', import.meta.url)))
  })

  it('skips push when device hash matches', async () => {
    const f = fakeAdb({ deviceHash: SCRCPY_JAR_SHA256 })
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    expect(f.log.pushes).toHaveLength(0)
    s.close()
  })

  it('starts server with expected args', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    const cmd = f.log.services.find((x) => x.startsWith('shell:'))!
    expect(cmd).toContain(`CLASSPATH=${DEVICE_JAR}`)
    expect(cmd).toContain('app_process / com.genymobile.scrcpy.Server 2.4')
    for (const a of [
      'tunnel_forward=true',
      'video_codec=h264',
      'audio=false',
      'control=true',
      'cleanup=true',
      'max_size=1024',
      'video_bit_rate=4000000',
      'video_codec_options=i-frame-interval=2',
    ])
      expect(cmd).toContain(a)
    expect(cmd).toMatch(/scid=[0-9a-f]{8}/)
    const scid = /scid=([0-9a-f]{8})/.exec(cmd)![1]
    expect(f.log.services.filter((x) => x === `localabstract:scrcpy_${scid}`)).toHaveLength(2)
    s.close()
  })

  it('retries abstract socket until server listens', async () => {
    const f = fakeAdb({ failFirstOpens: 3 })
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    expect(s.width).toBe(576)
    s.close()
  })

  it('parses meta and packets', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    expect([s.width, s.height]).toEqual([576, 1280])
    const got: { kind: string; ptsMs: number; data: Uint8Array }[] = []
    s.onPacket((p) => got.push(p))
    await new Promise((r) => setTimeout(r, 20))
    expect(got.map((p) => p.kind)).toEqual(['config', 'key', 'delta'])
    expect(got[1]!.ptsMs).toBe(1)
    expect([...got[2]!.data]).toEqual([4, 5])
    s.close()
  })

  it('touch maps 0..1 to pixels', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    s.touch('down', 0.5, 0.5)
    const msg = Buffer.concat(f.control.written)
    expect(msg[0]).toBe(2)
    expect(msg[1]).toBe(0)
    expect(msg.readInt32BE(10)).toBe(288)
    expect(msg.readInt32BE(14)).toBe(640)
    expect(msg.readUInt16BE(18)).toBe(576)
    expect(msg.readUInt16BE(20)).toBe(1280)
    s.close()
  })

  it('touch clamps out of range and sends key and text', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    s.touch('move', 2, -1)
    s.key(4)
    await s.text('hi')
    const all = Buffer.concat(f.control.written)
    expect(all.readInt32BE(10)).toBe(575)
    expect(all.readInt32BE(14)).toBe(0)
    // touch 32 + keycode down/up 14*2 + text(5+2)
    expect(all.length).toBe(32 + 28 + 7)
    expect(all[32]).toBe(0)
    expect(all.readInt32BE(34)).toBe(4)
    expect(all[32 + 28]).toBe(1)
    s.close()
  })

  it('non-English text and pasted line breaks go through the device clipboard, and keys pressed later do not overtake them', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    await s.text('안녕')
    const second = s.text('a\nb', true)
    s.key(67)
    await second
    await new Promise((r) => setTimeout(r, 20))
    // SET_CLIPBOARD(9): sequence 8 bytes, paste 1 byte, length 4 bytes, text.
    expect(
      f.control.written.map((m) => [m[0], m[0] === 9 ? [m[9], m.toString('utf8', 14)] : m.readInt32BE(2)]),
    ).toEqual([
      [9, [1, '안녕']],
      [9, [1, 'a\nb']],
      [0, 67],
      [0, 67],
    ])
    await expect(s.text('가'.repeat(100_000))).rejects.toThrow()
    s.close()
  })

  it('sends a key with Shift held down', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    s.key(123, true)
    expect(f.control.written.map((m) => [m[1], m.readInt32BE(2), m.readInt32BE(10)])).toEqual([
      [0, 59, 0x41],
      [0, 123, 0x41],
      [1, 123, 0x41],
      [1, 59, 0],
    ])
    s.close()
  })

  it('reports only text copied on the device', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    const got: string[] = []
    s.onCopied((t) => got.push(t))
    const report = (t: string) => {
      const b = Buffer.from(t)
      const head = Buffer.alloc(5)
      head.writeUInt32BE(b.length, 1)
      return Buffer.concat([head, b])
    }
    await s.text('안녕')
    // The device also reports text that we pasted as copied.
    f.control.feed(report('안녕'))
    const real = report('copied on the device')
    f.control.feed(real.subarray(0, 7))
    f.control.feed(real.subarray(7))
    await new Promise((r) => setTimeout(r, 20))
    expect(got).toEqual(['copied on the device'])
    s.close()
  })

  it('on a device with a keyboard, attaches one keyboard and presses it; without one, inserts characters as before', async () => {
    const types = (f: ReturnType<typeof fakeAdb>) => f.control.written.map((b) => b[0])
    const old = fakeAdb({ config: 'config: ko-rKR-nokeys-keyshidden' })
    const a = await startScrcpy(old.adb, 'emulator-5554', OPTS)
    await a.typed('a', 'KeyA', false)
    // INJECT_TEXT
    expect(types(old)).toEqual([1])
    a.close()
    const f = fakeAdb({ config: 'config: ko-rKR-qwerty-keysexposed' })
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    await s.typed('a', 'KeyA', false)
    await s.typed('A', 'KeyA', true)
    // Keyboard creation (12) once, press and release (13) twice per character.
    expect(types(f)).toEqual([12, 13, 13, 13, 13])
    expect([...f.control.written[1]!.subarray(5)]).toEqual([0, 0, 4, 0, 0, 0, 0, 0])
    expect([...f.control.written[3]!.subarray(5)]).toEqual([2, 0, 4, 0, 0, 0, 0, 0])
    // Characters that differ from the same position on a US keyboard would be wrong if pressed on the keyboard.
    await s.typed('q', 'KeyA', false)
    s.key(66, false, { code: 'Enter', key: 'Enter' })
    s.key(4)
    await new Promise((r) => setTimeout(r, 20))
    expect(types(f).slice(5)).toEqual([1, 13, 13, 0, 0])
    s.close()
  })

  it('close kills server stream and ends once', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    const ends: (Error | undefined)[] = []
    s.onEnd((e) => ends.push(e))
    s.close()
    s.close()
    expect(f.server.stream.destroyed).toBe(true)
    expect(f.video.stream.destroyed).toBe(true)
    expect(f.control.stream.destroyed).toBe(true)
    expect(ends).toEqual([undefined])
  })

  it('routes stream errors to onEnd', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    const ends: (Error | undefined)[] = []
    s.onEnd((e) => ends.push(e))
    f.control.stream.destroy(new Error('the tunnel dropped'))
    await new Promise((r) => setTimeout(r, 10))
    expect(ends).toHaveLength(1)
    expect(ends[0]?.message).toContain('the tunnel dropped')
    expect(f.video.stream.destroyed).toBe(true)
  })

  it('ends when video stream closes', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    const ends: (Error | undefined)[] = []
    s.onEnd((e) => ends.push(e))
    f.video.stream.push(null)
    await new Promise((r) => setTimeout(r, 10))
    expect(ends).toHaveLength(1)
  })

  it('fails and cleans up when socket never opens', async () => {
    const f = fakeAdb({ failFirstOpens: 1000 })
    await expect(startScrcpy(f.adb, 'emulator-5554', { ...OPTS, timeoutMs: 400 })).rejects.toThrow()
    expect(f.server.stream.destroyed).toBe(true)
  })

  it('fails fast with the server cause when server stream ends early', async () => {
    const f = fakeAdb({ failFirstOpens: 1000 })
    const orig = f.adb.openService
    f.adb.openService = async (serial, service) => {
      const r = await orig(serial, service)
      if (service.startsWith('shell:')) setTimeout(() => r.destroy(new Error('server exited')), 150)
      return r
    }
    const t0 = Date.now()
    await expect(startScrcpy(f.adb, 'emulator-5554', OPTS)).rejects.toThrow('server exited')
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  it('fails fast when server stream closes without error', async () => {
    const f = fakeAdb({ failFirstOpens: 1000 })
    const orig = f.adb.openService
    f.adb.openService = async (serial, service) => {
      const r = await orig(serial, service)
      if (service.startsWith('shell:')) setTimeout(() => r.destroy(), 150)
      return r
    }
    const t0 = Date.now()
    await expect(startScrcpy(f.adb, 'emulator-5554', OPTS)).rejects.toThrow('The scrcpy server ended')
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  describe('stream framing', () => {
    // Mixes in packets with large payloads so that they are cut in the middle of headers and bodies.
    const payload = (n: number, seed: number) => Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff)
    const whole = Buffer.concat([
      metaBytes(576, 1280),
      packet('config', 0, [0, 0, 0, 1, 0x67, 1, 2]),
      packet('key', 1000, payload(3000, 1)),
      packet('delta', 34000, payload(5, 2)),
      packet('delta', 67000, payload(700, 3)),
      packet('key', 2_000_000, payload(1, 4)),
    ])
    const collect = async (chunks: Buffer[]) => {
      const f = fakeAdb({ stream: chunks })
      const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
      const got: { kind: string; ptsMs: number; data: number[] }[] = []
      s.onPacket((p) => got.push({ kind: p.kind, ptsMs: p.ptsMs, data: [...p.data] }))
      await new Promise((r) => setTimeout(r, 50))
      s.close()
      return got
    }
    const split = (sizes: number[]) => {
      const out: Buffer[] = []
      let off = 0
      for (let i = 0; off < whole.length; i++) {
        const n = sizes[i % sizes.length]!
        out.push(whole.subarray(off, off + n))
        off += n
      }
      return out
    }

    it('yields identical packets for any chunk boundaries', async () => {
      const expected = await collect([whole])
      expect(expected.map((p) => p.kind)).toEqual(['config', 'key', 'delta', 'delta', 'key'])
      expect(expected.map((p) => p.ptsMs)).toEqual([0, 1, 34, 67, 2000])
      expect(expected[1]!.data).toEqual(payload(3000, 1))
      // One byte at a time; in the middle of the dummy byte, name, meta and packet header; at the 12-byte header boundary; mid-body
      for (const sizes of [[1], [7], [13, 64, 1], [65, 11, 12, 1, 4000], [78, 5, 1000, 3]])
        expect(await collect(split(sizes))).toEqual(expected)
    })
  })

  describe('size update from SPS', () => {
    /** One baseline SPS (Annex-B). The size is a multiple of 16, so no crop is needed. */
    function sps(width: number, height: number): Buffer {
      const bits: number[] = []
      const put = (v: number, n: number) => {
        for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1)
      }
      const ue = (v: number) => {
        const x = v + 1
        const len = Math.floor(Math.log2(x))
        put(0, len)
        put(x, len + 1)
      }
      put(66, 8) // profile_idc: baseline
      put(0, 8)
      put(30, 8) // level
      ue(0) // sps id
      ue(0) // log2_max_frame_num_minus4
      ue(0) // poc type
      ue(0) // log2_max_poc_lsb_minus4
      ue(1) // max_num_ref_frames
      put(0, 1)
      ue(width / 16 - 1)
      ue(height / 16 - 1)
      put(1, 1) // frame_mbs_only
      put(1, 1) // direct_8x8
      put(0, 1) // no crop
      put(0, 1) // no vui
      put(1, 1) // rbsp trailing bit
      while (bits.length % 8) bits.push(0)
      const rbsp = Buffer.alloc(bits.length / 8)
      bits.forEach((b, i) => (rbsp[i >> 3]! |= b << (7 - (i & 7))))
      return Buffer.concat([Buffer.from([0, 0, 0, 1, 0x67]), rbsp])
    }

    it('updates width/height and touch pixels after a rotated SPS', async () => {
      const chunks = [metaBytes(576, 1280), packet('config', 0, [...sps(1280, 576)])]
      const f = fakeAdb({ stream: chunks })
      const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
      // Starts with the meta size.
      await new Promise((r) => setTimeout(r, 30))
      expect([s.width, s.height]).toEqual([1280, 576])
      s.touch('down', 0.5, 0.5)
      const msg = Buffer.concat(f.control.written)
      expect(msg.readInt32BE(10)).toBe(640)
      expect(msg.readInt32BE(14)).toBe(288)
      expect(msg.readUInt16BE(18)).toBe(1280)
      expect(msg.readUInt16BE(20)).toBe(576)
      s.close()
    })
  })
})
