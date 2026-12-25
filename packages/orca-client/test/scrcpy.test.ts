import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SCRCPY_JAR_SHA256, defaultScrcpyJarPath, startScrcpy, type ScrcpyAdb } from '../src/scrcpy.js'

const DEVICE_JAR = '/data/local/tmp/krill-scrcpy-server-v2.4.jar'

/** 시험용 스트림: feed로 읽기 쪽에 바이트를 넣고, 쓰기는 written에 모은다. */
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
        throw new Error('아직 서버가 듣지 않는다')
      }
      abstractOpens++
      if (abstractOpens === 1) {
        // 첫 소켓에만 더미 바이트 + 이름 + codec meta가 온다.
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
    // 묶은 앱(데스크톱)은 vendor 폴더가 없어 jar 경로를 따로 넘긴다.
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
    // 터치 32 + keycode down/up 14*2 + text(5+2)
    expect(all.length).toBe(32 + 28 + 7)
    expect(all[32]).toBe(0)
    expect(all.readInt32BE(34)).toBe(4)
    expect(all[32 + 28]).toBe(1)
    s.close()
  })

  it('영문이 아닌 글과 붙여 넣은 줄바꿈은 기기 클립보드로 가고, 뒤에 누른 키가 앞서지 않는다', async () => {
    const f = fakeAdb()
    const s = await startScrcpy(f.adb, 'emulator-5554', OPTS)
    await s.text('안녕')
    const second = s.text('a\nb', true)
    s.key(67)
    await second
    await new Promise((r) => setTimeout(r, 20))
    // SET_CLIPBOARD(9): 순번 8바이트, 붙여 넣기 1바이트, 길이 4바이트, 글.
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

  it('Shift를 누른 채 키를 보낸다', async () => {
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

  it('기기에서 복사한 글만 알린다', async () => {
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
    // 우리가 붙여 넣은 글도 기기는 복사한 것으로 알려 온다.
    f.control.feed(report('안녕'))
    const real = report('기기에서 복사')
    f.control.feed(real.subarray(0, 7))
    f.control.feed(real.subarray(7))
    await new Promise((r) => setTimeout(r, 20))
    expect(got).toEqual(['기기에서 복사'])
    s.close()
  })

  it('자판이 있는 기기에는 자판을 하나 붙여 누르고, 없으면 예전처럼 글자로 넣는다', async () => {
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
    // 자판 만들기(12)는 한 번, 누름·뗌(13)은 글자마다 두 번.
    expect(types(f)).toEqual([12, 13, 13, 13, 13])
    expect([...f.control.written[1]!.subarray(5)]).toEqual([0, 0, 4, 0, 0, 0, 0, 0])
    expect([...f.control.written[3]!.subarray(5)]).toEqual([2, 0, 4, 0, 0, 0, 0, 0])
    // 영문 자판의 같은 자리와 다른 글자는 자판으로 누르면 틀린다.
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
    f.control.stream.destroy(new Error('터널이 끊겼다'))
    await new Promise((r) => setTimeout(r, 10))
    expect(ends).toHaveLength(1)
    expect(ends[0]?.message).toContain('터널이 끊겼다')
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
      if (service.startsWith('shell:')) setTimeout(() => r.destroy(new Error('서버 종료됨')), 150)
      return r
    }
    const t0 = Date.now()
    await expect(startScrcpy(f.adb, 'emulator-5554', OPTS)).rejects.toThrow('서버 종료됨')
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
    await expect(startScrcpy(f.adb, 'emulator-5554', OPTS)).rejects.toThrow('scrcpy 서버가 끝났다')
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  describe('stream framing', () => {
    // 페이로드가 큰 패킷을 섞어 머리·본문 중간에서 잘리게 한다.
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
      // 1바이트씩, 더미 바이트·이름·meta·패킷 머리 중간, 머리 12바이트 경계, 본문 중간
      for (const sizes of [[1], [7], [13, 64, 1], [65, 11, 12, 1, 4000], [78, 5, 1000, 3]])
        expect(await collect(split(sizes))).toEqual(expected)
    })
  })

  describe('size update from SPS', () => {
    /** 베이스라인 SPS 하나(Annex-B). 크기는 16 배수라 crop 없이 쓴다. */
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
      // meta 크기로 시작한다.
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
