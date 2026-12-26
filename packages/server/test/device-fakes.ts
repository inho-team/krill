import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { connect } from 'node:net'
import { PassThrough, type Duplex } from 'node:stream'
import {
  TunnelOpenError,
  type OrcaConnection,
  type OrcaEmuAttach,
  type OrcaEmuAvailability,
  type OrcaEmuDevice,
  type ScrcpyPacket,
  type StartScrcpyOptions,
} from '@pitter/orca-client'
import type { DeviceStatus } from '@pitter/protocol'
import { WebSocketServer, type WebSocket } from 'ws'
import type { DeviceViewer } from '../src/devices/device-session.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'

type Call = { method: string; args: unknown[] }

export type FakeTunnel = {
  generation: number
  windowV2: boolean
  closed: boolean
  opened: number[]
  open(port: number): Promise<Duplex>
  close(): void
  /** Closes as if the remote side had cut it. */
  drop(): void
}

export type FakeScrcpy = {
  serial: string
  opts: StartScrcpyOptions
  width: number
  height: number
  closed: boolean
  touches: [string, number, number][]
  keys: (number | [number, 'shift'])[]
  /** The text that came with the pressed spot. */
  typed: [string, string, boolean][]
  texts: string[]
  pasted: string[]
  /** Copies text on the device. */
  copy(text: string): void
  packet(p: ScrcpyPacket): void
  end(e?: Error): void
}

/** The fake orca parts for the device service (tunnel, emulator, adb, scrcpy). Only behavior, without real RPC or sockets. */
export function deviceFakes() {
  const calls: Call[] = []
  const tunnels: FakeTunnel[] = []
  const scrcpys: FakeScrcpy[] = []
  const state = {
    availability: {
      platform: 'darwin',
      iosReady: true,
      android: { sdkFound: true },
      message: '',
    } as OrcaEmuAvailability,
    devices: [] as OrcaEmuDevice[],
    adbDevices: [] as { serial: string; state: string }[],
    avdNames: {} as Record<string, string>,
    /** The error that makes emulator.shutdown fail. */
    shutdownError: undefined as Error | undefined,
    typeError: undefined as Error | undefined,
    /** Whether Device Hub intercepted the input. */
    blocked: false,
    /** If set, a paste waits for this promise. */
    pasteHold: undefined as Promise<void> | undefined,
    /** The error that makes emulator.listDevices fail. */
    listError: undefined as Error | undefined,
    /** The error that makes opening a tunnel fail. */
    tunnelError: undefined as Error | undefined,
    /** The error that makes opening the adb port (5037) fail. */
    adbError: undefined as Error | undefined,
    attach: async (p: { device: string; backend: 'ios' | 'android' }): Promise<OrcaEmuAttach> => {
      throw new Error(`no fake attach set: ${p.backend}`)
    },
    /** If set, startScrcpy waits for this promise (when rejected, it fails with that error). */
    scrcpyHold: undefined as Promise<void> | undefined,
    /** The error that makes adb shell fail. */
    shellError: undefined as Error | undefined,
    /** Output of adb shell. By default a device that has finished booting (`getprop sys.boot_completed` → 1). */
    shellOut: (_serial: string, cmd: string): string => (cmd === 'getprop sys.boot_completed' ? '1\n' : ''),
    /** When a port other than adb is opened (iOS serve-sim). */
    openPort: async (port: number): Promise<Duplex> => {
      throw new TunnelOpenError('destination_error', `no fake port ${port}`)
    },
  }
  const rec = (method: string, ...args: unknown[]) => calls.push({ method, args })

  const deps: Pick<OrcaDeps, 'openTunnel' | 'emulator' | 'adb' | 'startScrcpy'> = {
    openTunnel: async (_conn, o) => {
      rec('openTunnel')
      if (state.tunnelError) throw state.tunnelError
      const t: FakeTunnel = {
        generation: tunnels.length + 1,
        windowV2: true,
        closed: false,
        opened: [],
        async open(port) {
          if (t.closed) throw new Error('the tunnel is closed')
          t.opened.push(port)
          if (port === 5037) {
            if (state.adbError) throw state.adbError
            return new PassThrough()
          }
          return state.openPort(port)
        },
        close() {
          if (t.closed) return
          t.closed = true
          o?.onClosed?.(new Error('the tunnel was closed'))
        },
        drop() {
          if (t.closed) return
          t.closed = true
          o?.onClosed?.(new Error('remote disconnected'))
        },
      }
      tunnels.push(t)
      return t as never
    },
    emulator: {
      availability: async () => state.availability,
      listDevices: async () => {
        rec('listDevices')
        if (state.listError) throw state.listError
        return state.devices
      },
      attach: async (_c: OrcaConnection, p: { device: string; backend: 'ios' | 'android' }) => {
        rec('attach', p)
        return state.attach(p)
      },
      shutdown: async (_c: OrcaConnection, device: string) => {
        rec('shutdown', device)
        if (state.shutdownError) throw state.shutdownError
      },
      button: async (_c: OrcaConnection, device: string, name: string) => void rec('button', device, name),
      rotate: async (_c: OrcaConnection, device: string, o: string) => void rec('rotate', device, o),
      type: async (_c: OrcaConnection, device: string, text: string) => {
        rec('type', device, text)
        if (state.typeError) throw state.typeError
      },
      paste: async (_c: OrcaConnection, device: string, text: string) => {
        rec('paste', device, text)
        await state.pasteHold
      },
      inputBlocked: async () => state.blocked,
      logcat: async () => [],
    },
    adb: (open) =>
      ({
        devices: async () => {
          ;(await open()).destroy()
          return state.adbDevices
        },
        avdName: async (serial: string) => {
          ;(await open()).destroy()
          return state.avdNames[serial] ?? ''
        },
        shell: async (serial: string, cmd: string) => {
          ;(await open()).destroy()
          rec('shell', serial, cmd)
          if (state.shellError) throw state.shellError
          return state.shellOut(serial, cmd)
        },
        push: async () => undefined,
        openService: async () => await open(),
        version: async () => 41,
      }) as never,
    startScrcpy: async (_adb, serial, opts) => {
      rec('startScrcpy', serial, opts)
      const hold = state.scrcpyHold
      state.scrcpyHold = undefined
      if (hold) await hold
      const packetCbs: ((p: ScrcpyPacket) => void)[] = []
      const copiedCbs: ((t: string) => void)[] = []
      const endCbs: ((e?: Error) => void)[] = []
      const s: FakeScrcpy = {
        serial,
        opts,
        width: 576,
        height: 1280,
        closed: false,
        touches: [],
        keys: [],
        typed: [],
        texts: [],
        pasted: [],
        copy: (t) => copiedCbs.forEach((cb) => cb(t)),
        packet: (p) => packetCbs.forEach((cb) => cb(p)),
        end: (e) => endCbs.forEach((cb) => cb(e)),
      }
      scrcpys.push(s)
      return {
        get width() {
          return s.width
        },
        get height() {
          return s.height
        },
        onPacket: (cb) => void packetCbs.push(cb),
        onEnd: (cb) => void endCbs.push(cb),
        touch: (a, x, y) => void s.touches.push([a, x, y]),
        key: (k, shift) => void s.keys.push(shift ? [k, 'shift'] : k),
        typed: async (t, code, shift) => void s.typed.push([t, code, shift]),
        text: async (t, paste) => void (paste ? s.pasted : s.texts).push(t),
        onCopied: (cb) => void copiedCbs.push(cb),
        close: () => {
          s.closed = true
        },
      }
    },
  }
  const callsOf = (method: string) => calls.filter((c) => c.method === method).map((c) => c.args)
  return { deps, state, calls, callsOf, tunnels, scrcpys }
}

/** A fake screen that collects the states and frames it receives. buffered imitates a slow screen. */
export function fakeViewer() {
  const v = {
    buffered: 0,
    statuses: [] as DeviceStatus[],
    frames: [] as Uint8Array[],
    viewer: undefined as unknown as DeviceViewer,
  }
  v.viewer = {
    status: (s) => void v.statuses.push(s),
    frame: (b) => void v.frames.push(b),
    bufferedAmount: () => v.buffered,
    h264: true,
  }
  return v
}

/** A small fake JPEG with the width and height in SOF0. tag tells them apart. */
export function fakeJpeg(w: number, h: number, tag: number, pad = 0): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe0, 0x00, 0x04, tag, 0x00]),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03]),
    Buffer.alloc(12 + pad, tag),
    Buffer.from([0xff, 0xd9]),
  ])
}

/** The avcC settings measured on an iPhone 17 Pro (H.264 High 5.1). */
const AVCC = '01640033ffe1001627640033ac13143c04c0149e6a9a81010103c20108f801000428ee3cb0'
/** A piece of serve-sim `/stream.avcc`: length, kind (1 settings, 2 keyframe, 3 the rest, 4 first JPEG), content. */
export function avcc(tag: 1 | 2 | 3 | 4, body = 0, size = 4): Buffer {
  const nal = Buffer.alloc(size, body)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(size)
  const data = tag === 1 ? Buffer.from(AVCC, 'hex') : tag === 4 ? nal : Buffer.concat([length, nal])
  const head = Buffer.alloc(5)
  head.writeUInt32BE(data.length + 1)
  head[4] = tag
  return Buffer.concat([head, data])
}

/** Imitates serve-sim: MJPEG (multipart, boundary=frame) and the input WebSocket on the same port. */
export async function fakeServeSim() {
  const clients: ServerResponse[] = []
  /** H.264 (/stream.avcc) connections. Accepted only when ctl.h264 is true. */
  const videos: ServerResponse[] = []
  const inputs: Buffer[] = []
  /** If true, MJPEG requests get no answer (not even headers). */
  const ctl = { hold: false, h264: false, requests: 0, orientation: undefined as string | undefined }
  const sockets: WebSocket[] = []
  /** Tells that the screen was rotated. */
  const turn = (orientation: string) => {
    const msg = Buffer.concat([Buffer.from([0x82]), Buffer.from(JSON.stringify({ width: 4, height: 8, orientation }))])
    for (const ws of sockets) ws.send(msg)
  }
  const server: Server = createServer((req, res) => {
    if (req.url === '/helper/x/stream.avcc' && ctl.h264) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.flushHeaders()
      videos.push(res)
      return
    }
    if (req.url !== '/helper/x/stream.mjpeg') {
      res.writeHead(404).end()
      return
    }
    ctl.requests++
    if (ctl.hold) return
    res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=frame' })
    res.flushHeaders()
    clients.push(res)
  })
  const wss = new WebSocketServer({ server, path: '/helper/x/ws' })
  wss.on('connection', (ws) => {
    ws.on('message', (m) => inputs.push(m as Buffer))
    sockets.push(ws)
    if (ctl.orientation) turn(ctl.orientation)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  return {
    port,
    inputs,
    clients,
    videos,
    ctl,
    turn,
    /** Writes one JPEG to every open stream. With split it is written in two parts. */
    async push(jpeg: Buffer, split = false) {
      const part = Buffer.concat([
        Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`),
        jpeg,
        Buffer.from('\r\n'),
      ])
      for (const c of clients) {
        if (split) {
          const mid = Math.floor(part.length / 2)
          c.write(part.subarray(0, mid))
          await new Promise((r) => setTimeout(r, 20))
          c.write(part.subarray(mid))
        } else c.write(part)
      }
    },
    /** Writes a piece to every open H.264 connection. */
    video(...parts: Buffer[]) {
      for (const v of videos) v.write(Buffer.concat(parts))
    },
    endStreams() {
      for (const c of clients.splice(0)) c.end()
    },
    /** Passed on so that a fake tunnel attaches to this server. */
    openPort: async (p: number): Promise<Duplex> => {
      if (p !== port) throw new TunnelOpenError('destination_error', `another port ${p}`)
      const s = connect(port, '127.0.0.1')
      await new Promise<void>((r, j) => s.once('connect', () => r()).once('error', j))
      return s
    },
    attach: (deviceId: string): OrcaEmuAttach => ({
      backend: 'ios',
      deviceId,
      serial: null,
      streamPort: port,
      streamPath: '/helper/x/stream.mjpeg',
      inputPath: '/helper/x/ws',
      codec: 'mjpeg',
    }),
    close: async () => {
      for (const c of wss.clients) c.terminate()
      wss.close()
      server.closeAllConnections()
      await new Promise<void>((r) => server.close(() => r()))
    },
  }
}

export async function until<T>(get: () => T | undefined | false, what = 'the condition', ms = 2000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = get()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
