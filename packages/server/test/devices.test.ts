import { AdbError, OrcaRpcError, TunnelOpenError } from '@pitter/orca-client'
import { decodeDeviceFrame } from '@pitter/protocol'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test, vi } from 'vitest'
import { DeviceNotRunning } from '../src/devices/device-errors.js'
import { INPUT_CHECK_MS } from '../src/devices/device-ios.js'
import { DeviceService } from '../src/devices/devices.js'
import { avcc, deviceFakes, fakeJpeg, fakeServeSim, fakeViewer, until } from './device-fakes.js'

const conn = { endpoint: 'ws://fake' } as never
const BOOT_MESSAGE = 'Start the emulator in orca on that device'

let cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const c of cleanup.splice(0)) await c()
})

function service(extra: { scrcpyJarPath?: string; log?: (line: string) => void } = {}) {
  const f = deviceFakes()
  const svc = new DeviceService({ deps: f.deps, connection: () => conn, log: () => {}, ...extra })
  cleanup.push(async () => svc.closeAll())
  return { f, svc }
}

/** One running AVD (emulator-5554 = Pixel_9). */
function bootedAndroid(f: ReturnType<typeof deviceFakes>) {
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.adbDevices = [{ serial: 'emulator-5554', state: 'device' }]
  f.state.avdNames = { 'emulator-5554': 'Pixel_9' }
}

async function ios() {
  const { f, svc } = service()
  const sim = await fakeServeSim()
  cleanup.unshift(sim.close)
  f.state.openPort = sim.openPort
  f.state.attach = async (p) => sim.attach(p.device)
  return { f, svc, sim }
}

const frameOf = (b: Uint8Array) => decodeDeviceFrame(new Uint8Array(b).buffer)
const lastStatus = (v: ReturnType<typeof fakeViewer>) => v.statuses.at(-1)

test('list merges ios and android', async () => {
  const { f, svc } = service()
  f.state.devices = [
    { backend: 'ios', id: 'U1', name: 'iPhone 16', state: 'Shutdown' },
    { backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' },
  ]
  f.state.adbDevices = [{ serial: 'emulator-5554', state: 'device' }]
  f.state.avdNames = { 'emulator-5554': 'Pixel_9' }
  const r = await svc.list('h1')
  expect(r.devices).toEqual([
    { hostId: 'h1', id: 'ios:U1', platform: 'ios', name: 'iPhone 16', state: 'shutdown' },
    { hostId: 'h1', id: 'android:Pixel_9', platform: 'android', name: 'Pixel 9', state: 'booted' },
  ])
  expect(r.ios.available).toBe(true)
  expect(r.android.available).toBe(true)
  // No session uses it after the list, so the tunnel is closed.
  expect(f.tunnels.every((t) => t.closed)).toBe(true)
})

test('booted adb-only android appears by serial', async () => {
  const { f, svc } = service()
  f.state.devices = []
  f.state.adbDevices = [
    { serial: 'emulator-5556', state: 'device' },
    { serial: 'emulator-5558', state: 'offline' },
  ]
  f.state.avdNames = { 'emulator-5556': 'Other_AVD' }
  const r = await svc.list('h1')
  expect(r.devices).toEqual([
    { hostId: 'h1', id: 'android:emulator-5556', platform: 'android', name: 'Other_AVD', state: 'booted' },
  ])
})

test('list on windows host hides ios', async () => {
  const { f, svc } = service()
  // Measured (orca on the Windows host): on Windows the whole message is the Android SDK text.
  const sdk = 'Android SDK not found. Install Android Studio and set ANDROID_HOME.'
  f.state.availability = {
    platform: 'win32',
    iosReady: false,
    android: { sdkFound: false, message: sdk },
    message: sdk,
  }
  f.state.devices = [{ backend: 'ios', id: 'U1', name: 'iPhone', state: 'booted' }]
  const r = await svc.list('h1')
  expect(r.devices).toEqual([])
  expect(r.ios.available).toBe(false)
  // The iOS section does not carry the Android text, and has no message so that the screen can hide the iOS group (design section 7).
  expect(r.ios.message).toBeUndefined()
  expect(r.android.message).toBe(sdk)
  expect(r.android.available).toBe(false)
  // Without the SDK it does not look for adb (and does not open a tunnel).
  expect(f.callsOf('openTunnel')).toHaveLength(0)
})

test('list without adb keeps orca android state', async () => {
  const { f, svc } = service()
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'booted' }]
  f.state.adbError = new TunnelOpenError('destination_error', 'closed')
  const r = await svc.list('h1')
  expect(r.devices).toEqual([
    { hostId: 'h1', id: 'android:Pixel_9', platform: 'android', name: 'Pixel 9', state: 'booted' },
  ])
})

test('open ios attaches without worktree and streams jpeg', async () => {
  const { f, svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => sim.clients.length > 0, 'MJPEG request')
  await sim.push(fakeJpeg(300, 600, 1), true)
  await sim.push(fakeJpeg(300, 600, 2))
  await until(() => v.frames.length >= 2, 'two frames')
  expect(f.callsOf('attach')).toEqual([[{ device: 'U1', backend: 'ios' }]])
  expect(Object.keys(f.callsOf('attach')[0]![0] as object)).not.toContain('worktree')
  expect(f.tunnels[0]!.opened.every((p) => p === sim.port)).toBe(true)
  const fr = frameOf(v.frames[1]!)
  expect(fr).toMatchObject({ kind: 1, width: 300, height: 600 })
  expect(Buffer.from(fr.data).equals(fakeJpeg(300, 600, 2))).toBe(true)
  // It is live only once the input connection is done, and the JPEG size seen before that is told along with it.
  await until(() => lastStatus(v)?.state === 'live', 'live')
  expect(lastStatus(v)).toMatchObject({ width: 300, height: 600 })
})

test('remote iOS is received through the tunnel instead of attaching to streamPort directly', async () => {
  const { f, svc } = service()
  const sim = await fakeServeSim()
  cleanup.unshift(sim.close)
  // A port of the remote device: nobody listens on it on this device (ECONNREFUSED if attached directly).
  const probe = createServer()
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()))
  const remotePort = (probe.address() as AddressInfo).port
  await new Promise<void>((r) => probe.close(() => r()))
  f.state.openPort = async (p) => {
    if (p !== remotePort) throw new TunnelOpenError('destination_error', `another port ${p}`)
    return sim.openPort(sim.port)
  }
  f.state.attach = async (p) => ({ ...sim.attach(p.device), streamPort: remotePort })
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => sim.clients.length > 0, 'MJPEG request')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => v.frames.length >= 1, 'frame')
  await until(() => lastStatus(v)?.state === 'live', 'live')
})

test('ios touch goes to serve-sim ws as 0x03+json', async () => {
  const { svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => v.statuses.some((s) => s.state === 'live'), 'live')
  await svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.25 })
  await svc.input(id, { type: 'key', key: 'enter' })
  await until(() => sim.inputs.length >= 3, 'input messages')
  expect(sim.inputs[0]![0]).toBe(0x03)
  expect(JSON.parse(sim.inputs[0]!.subarray(1).toString())).toEqual({ type: 'begin', x: 0.5, y: 0.25 })
  // Special keys go as serve-sim keyboard frames (0x06 + HID usage, down and up).
  expect(sim.inputs[1]![0]).toBe(0x06)
  expect(JSON.parse(sim.inputs[1]!.subarray(1).toString())).toEqual({ type: 'down', usage: 40 })
  expect(JSON.parse(sim.inputs[2]!.subarray(1).toString())).toEqual({ type: 'up', usage: 40 })
})

test('ios keys wait for earlier text so typing order holds', async () => {
  const { f, svc, sim } = await ios()
  // orca emulator.type is slow (it runs serve-sim and pastes), and key frames go over WS at once. In a measurement "7", "8", delete became "78".
  const typed: [string, number][] = []
  f.deps.emulator.type = async (_c, _d, text) => {
    await new Promise((r) => setTimeout(r, 150))
    typed.push([text, sim.inputs.length])
  }
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => v.statuses.some((s) => s.state === 'live'), 'live')
  // Passes them one after another without waiting for the earlier input, as device-ws does.
  const sent = [
    svc.input(id, { type: 'text', text: '7' }),
    svc.input(id, { type: 'text', text: '8' }),
    svc.input(id, { type: 'key', key: 'backspace' }),
  ]
  await Promise.all(sent)
  await until(() => sim.inputs.length >= 2, 'delete frames')
  // Delete (0x06) goes out only after both characters are typed. Characters typed in a row are sent together.
  expect(typed).toEqual([['78', 0]])
  expect(sim.inputs[0]![0]).toBe(0x06)
})

async function liveIos(orientation?: string) {
  const t = await ios()
  t.sim.ctl.orientation = orientation
  const id = await t.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  t.svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  return { ...t, id, v }
}

test('Korean and pasted text on iOS go as a paste, and text that piled up is collected', async () => {
  const { f, svc, id } = await liveIos()
  let go = () => {}
  f.state.pasteHold = new Promise((r) => (go = r))
  const first = svc.input(id, { type: 'text', text: '안' })
  await until(() => f.callsOf('paste').length === 1, 'first paste')
  const rest = [
    svc.input(id, { type: 'text', text: '녕' }),
    svc.input(id, { type: 'text', text: '😀' }),
    svc.input(id, { type: 'text', text: 'a\r\nb', paste: true }),
    svc.input(id, { type: 'text', text: 'ok' }),
  ]
  go()
  await Promise.all([first, ...rest])
  expect(f.callsOf('paste')).toEqual([
    ['U1', '안'],
    ['U1', '녕😀'],
    ['U1', 'a\nb'],
  ])
  expect(f.callsOf('type')).toEqual([['U1', 'ok']])
})

test('pastes English too when the simulator keyboard is not an English layout', async () => {
  const { f, svc, id } = await liveIos()
  f.state.typeError = new OrcaRpcError('emulator.type', 'emulator_no_active', 'No active emulator stream')
  await svc.input(id, { type: 'text', text: 'hi' })
  expect(f.callsOf('paste')).toEqual([['U1', 'hi']])
  f.state.typeError = new OrcaRpcError('emulator.type', 'emulator_error', 'x')
  await expect(svc.input(id, { type: 'text', text: 'hi' })).rejects.toThrow()
})

test('tells the iOS orientation as the angle to turn the picture, and the rotate button turns to the next orientation', async () => {
  const { f, svc, sim, id, v } = await liveIos('landscape_left')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => lastStatus(v)?.turn === 90, '90 degrees')
  await svc.input(id, { type: 'rotate' })
  expect(f.callsOf('rotate')).toEqual([['U1', 'portrait']])
  sim.turn('portrait')
  await until(() => lastStatus(v)?.turn === undefined, 'portrait')
  sim.turn('landscape_right')
  await until(() => lastStatus(v)?.turn === -90, '-90 degrees')
  // A picture that arrives in landscape is already upright.
  await sim.push(fakeJpeg(600, 300, 1))
  await until(() => lastStatus(v)?.width === 600, 'landscape picture')
  expect(lastStatus(v)?.turn).toBeUndefined()
})

test('sends iOS edge drags, sound buttons and the Shift key in the serve-sim format', async () => {
  const { svc, sim, id } = await liveIos()
  await svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.98, edge: 3 })
  await svc.input(id, { type: 'button', name: 'volumeUp' })
  await svc.input(id, { type: 'key', key: 'end', shift: true })
  await until(() => sim.inputs.length === 6, 'input')
  expect(sim.inputs.map((b) => [b[0], JSON.parse(b.subarray(1).toString())])).toEqual([
    [0x03, { type: 'begin', x: 0.5, y: 0.98, edge: 3 }],
    [0x04, { button: 'volumeUp', page: 12, usage: 233 }],
    [0x06, { type: 'down', usage: 225 }],
    [0x06, { type: 'down', usage: 77 }],
    [0x06, { type: 'up', usage: 77 }],
    [0x06, { type: 'up', usage: 225 }],
  ])
})

test('ios home uses emulator.button', async () => {
  const { f, svc } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => v.statuses.some((s) => s.state === 'live'), 'live')
  await svc.input(id, { type: 'button', name: 'home' })
  await svc.input(id, { type: 'button', name: 'lock' })
  await svc.input(id, { type: 'button', name: 'back' })
  await svc.input(id, { type: 'text', text: 'hi' })
  await svc.input(id, { type: 'rotate' })
  await svc.input(id, { type: 'rotate' })
  expect(f.callsOf('button')).toEqual([
    ['U1', 'home'],
    ['U1', 'side_button'],
  ])
  expect(f.callsOf('type')).toEqual([['U1', 'hi']])
  expect(f.callsOf('rotate')).toEqual([
    ['U1', 'landscape_right'],
    ['U1', 'portrait_upside_down'],
  ])
})

test('open android starts scrcpy with phone size', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.devices.push({ backend: 'android', id: 'Tablet', name: 'Tablet', state: 'shutdown' })
  f.state.adbDevices.push({ serial: 'emulator-5556', state: 'device' })
  f.state.avdNames['emulator-5556'] = 'Tablet'
  const a = await svc.open('h1', 'android:Pixel_9', true)
  const b = await svc.open('h1', 'android:Tablet', false)
  expect(a).not.toBe(b)
  await until(() => f.scrcpys.length === 2, 'two scrcpy')
  const bySerial = Object.fromEntries(f.scrcpys.map((s) => [s.serial, s.opts]))
  expect(bySerial['emulator-5554']).toMatchObject({ maxSize: 1024, bitRate: 4_000_000 })
  expect(bySerial['emulator-5556']).toMatchObject({ maxSize: 1600, bitRate: 4_000_000 })
  // A running device is not attached. One tunnel per host.
  expect(f.callsOf('attach')).toHaveLength(0)
  expect(f.tunnels.filter((t) => !t.closed)).toHaveLength(1)
})

test('scrcpy jar path option reaches startScrcpy', async () => {
  // The desktop install carries the jar in the app resources and passes its path.
  const { f, svc } = service({ scrcpyJarPath: '/app/Resources/scrcpy/scrcpy-server-v2.4' })
  bootedAndroid(f)
  await svc.open('h1', 'android:Pixel_9', false)
  await until(() => f.scrcpys.length === 1, 'scrcpy')
  expect(f.scrcpys[0]!.opts.jarPath).toBe('/app/Resources/scrcpy/scrcpy-server-v2.4')
  // When it is not passed there is no key either (the default vendor path of orca-client).
  const other = service()
  bootedAndroid(other.f)
  await other.svc.open('h1', 'android:Pixel_9', false)
  await until(() => other.f.scrcpys.length === 1, 'scrcpy')
  expect(other.f.scrcpys[0]!.opts).not.toHaveProperty('jarPath')
})

test('same device shares one session', async () => {
  const { f, svc } = service()
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.attach = async (p) => ({
    backend: 'android',
    deviceId: p.device,
    serial: 'emulator-5554',
    streamPort: null,
    streamPath: null,
    inputPath: null,
    codec: 'h264',
  })
  const a = await svc.open('h1', 'android:Pixel_9', false)
  const b = await svc.open('h1', 'android:Pixel_9', true)
  expect(b).toBe(a)
  await until(() => f.scrcpys.length === 1, 'scrcpy')
  expect(f.callsOf('attach')).toEqual([[{ device: 'Pixel_9', backend: 'android' }]])
  expect(f.callsOf('startScrcpy')).toHaveLength(1)
})

test('slow viewer does not delay fast viewer', async () => {
  const { svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const slow = fakeViewer()
  const fast = fakeViewer()
  slow.buffered = 2 * 1024 * 1024
  svc.attachViewer(id, slow.viewer)
  svc.attachViewer(id, fast.viewer)
  await until(() => sim.clients.length > 0, 'MJPEG request')
  for (let i = 1; i <= 3; i++) {
    await sim.push(fakeJpeg(10, 20, i))
    await until(() => fast.frames.length === i, `fast screen frame ${i}`)
  }
  expect(slow.frames).toHaveLength(0)
  slow.buffered = 0
  await until(() => slow.frames.length > 0, 'slow screen released')
  await new Promise((r) => setTimeout(r, 120))
  expect(slow.frames).toHaveLength(1)
  expect(Buffer.from(frameOf(slow.frames[0]!).data).equals(fakeJpeg(10, 20, 3))).toBe(true)
})

const pkt = (kind: 'config' | 'key' | 'delta', size: number, tag: number) => ({
  kind,
  ptsMs: tag,
  data: new Uint8Array(size).fill(tag),
})

test('h264 drops deltas until next key when backlog exceeds 2MB', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const slow = fakeViewer()
  const fast = fakeViewer()
  svc.attachViewer(id, slow.viewer)
  svc.attachViewer(id, fast.viewer)
  const s = await until(() => f.scrcpys[0], 'scrcpy')
  slow.buffered = 2 * 1024 * 1024
  s.packet(pkt('config', 30, 1))
  s.packet(pkt('key', 100, 2))
  for (let i = 3; i <= 5; i++) s.packet(pkt('delta', 800 * 1024, i))
  s.packet(pkt('delta', 10, 6))
  s.packet(pkt('key', 100, 7))
  s.packet(pkt('delta', 10, 8))
  expect(fast.frames.map((b) => frameOf(b).kind)).toEqual([2, 3, 4, 4, 4, 4, 3, 4])
  expect(frameOf(fast.frames[0]!)).toMatchObject({ width: 576, height: 1280 })
  expect(slow.frames).toHaveLength(0)
  slow.buffered = 0
  await until(() => slow.frames.length >= 3, 'slow screen released')
  await new Promise((r) => setTimeout(r, 120))
  expect(slow.frames.map((b) => [frameOf(b).kind, frameOf(b).data[0]])).toEqual([
    [2, 1],
    [3, 7],
    [4, 8],
  ])
})

test('late viewer gets config, key and deltas since key at once', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const first = fakeViewer()
  svc.attachViewer(id, first.viewer)
  const s = await until(() => f.scrcpys[0], 'scrcpy')
  s.packet(pkt('config', 30, 1))
  s.packet(pkt('key', 100, 2))
  s.packet(pkt('delta', 10, 3))
  s.packet(pkt('key', 100, 4))
  s.packet(pkt('delta', 10, 5))
  s.packet(pkt('delta', 10, 6))
  const late = fakeViewer()
  svc.attachViewer(id, late.viewer)
  expect(late.frames.map((b) => [frameOf(b).kind, frameOf(b).data[0]])).toEqual([
    [2, 1],
    [3, 4],
    [4, 5],
    [4, 6],
  ])
  expect(lastStatus(late)?.state).toBe('live')
})

test('idle session closes 60s after last viewer', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  const detach = svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(f.scrcpys).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(f.scrcpys[0]!.closed).toBe(false)
  detach()
  await vi.advanceTimersByTimeAsync(59_000)
  expect(f.scrcpys[0]!.closed).toBe(false)
  // Attaching again and leaving restarts the clock.
  const again = svc.attachViewer(id, v.viewer)
  again()
  await vi.advanceTimersByTimeAsync(59_000)
  expect(f.scrcpys[0]!.closed).toBe(false)
  await vi.advanceTimersByTimeAsync(1_500)
  expect(f.scrcpys[0]!.closed).toBe(true)
  expect(f.tunnels[0]!.closed).toBe(true)
  expect(() => svc.attachViewer(id, v.viewer)).toThrow()
})

test('reconnects after tunnel close', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(lastStatus(v)?.state).toBe('live')
  f.tunnels[0]!.drop()
  f.scrcpys[0]!.end(new Error('stream closed'))
  expect(lastStatus(v)?.state).toBe('reconnecting')
  await vi.advanceTimersByTimeAsync(2_000)
  expect(lastStatus(v)?.state).toBe('live')
  expect(f.tunnels).toHaveLength(2)
  expect(f.scrcpys).toHaveLength(2)
  expect(f.scrcpys[0]!.closed).toBe(true)

  // Second drop: when the tunnel does not come back, disconnected after 30 seconds.
  f.state.tunnelError = new Error('orca is off')
  f.tunnels[1]!.drop()
  expect(lastStatus(v)?.state).toBe('reconnecting')
  await vi.advanceTimersByTimeAsync(29_000)
  expect(lastStatus(v)?.state).toBe('reconnecting')
  await vi.advanceTimersByTimeAsync(1_500)
  expect(lastStatus(v)?.state).toBe('disconnected')
  const tries = f.callsOf('openTunnel').length
  await vi.advanceTimersByTimeAsync(30_000)
  expect(f.callsOf('openTunnel')).toHaveLength(tries)
})

test('stream end marks disconnected', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  const s = await until(() => f.scrcpys[0], 'scrcpy')
  await until(() => lastStatus(v)?.state === 'live', 'live')
  s.end()
  expect(lastStatus(v)?.state).toBe('disconnected')
  // Reopening a dropped session gives a new session.
  const again = await svc.open('h1', 'android:Pixel_9', false)
  expect(again).not.toBe(id)
})

test('ios stream end marks disconnected', async () => {
  const { svc, sim } = await ios()
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  sim.endStreams()
  await until(() => lastStatus(v)?.state === 'disconnected', 'disconnected')
})

/** Opens an iOS session up to live on a fake clock (the serve-sim fake is a real socket, so it runs with setImmediate). */
async function liveIosWithFakeClock() {
  const r = await ios()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  r.f.state.devices = [{ backend: 'ios', id: 'U1', name: 'iPhone', state: 'Booted' }]
  const id = await r.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  r.svc.attachViewer(id, v.viewer)
  for (let i = 0; i < 5000 && lastStatus(v)?.state !== 'live'; i++) await new Promise((x) => setImmediate(x))
  expect(lastStatus(v)?.state).toBe('live')
  return { ...r, v }
}
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((x) => setImmediate(x))
}

test('ios with no frames for 10s and device not booted goes disconnected', async () => {
  // orca shutdownDevice only does simctl shutdown and leaves serve-sim. Even when MJPEG does not end, it does not stay on a frozen screen.
  const { f, v } = await liveIosWithFakeClock()
  await vi.advanceTimersByTimeAsync(9_000)
  await settle()
  expect(f.callsOf('listDevices')).toHaveLength(0)
  f.state.devices = [{ backend: 'ios', id: 'U1', name: 'iPhone', state: 'Shutdown' }]
  await vi.advanceTimersByTimeAsync(1_500)
  await settle()
  expect(f.callsOf('listDevices')).toHaveLength(1)
  expect(lastStatus(v)?.state).toBe('disconnected')
})

test('ios with no frames but device still booted stays live', async () => {
  const { f, v } = await liveIosWithFakeClock()
  for (let i = 1; i <= 3; i++) {
    await vi.advanceTimersByTimeAsync(10_500)
    await settle()
    expect(f.callsOf('listDevices')).toHaveLength(i)
  }
  // Failing to read the list does not cut it.
  f.state.listError = new Error('orca is busy')
  await vi.advanceTimersByTimeAsync(10_500)
  await settle()
  expect(v.statuses.map((s) => s.state)).not.toContain('disconnected')
  expect(lastStatus(v)?.state).toBe('live')
})

test('ios frames keep the watchdog quiet', async () => {
  const { f, sim, v } = await liveIosWithFakeClock()
  for (let i = 1; i <= 4; i++) {
    await vi.advanceTimersByTimeAsync(5_000)
    await sim.push(fakeJpeg(10, 20, i))
    for (let k = 0; k < 2000 && v.frames.length < i; k++) await new Promise((x) => setImmediate(x))
  }
  expect(v.frames).toHaveLength(4)
  expect(f.callsOf('listDevices')).toHaveLength(0)
  expect(lastStatus(v)?.state).toBe('live')
})

test('adb refused maps to adb_not_running', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.adbError = new TunnelOpenError('destination_error', 'Browser tunnel destination failed: destination_error')
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)).toMatchObject({ code: 'adb_not_running', message: BOOT_MESSAGE })
})

test('android attach refused maps to android_boot_refused', async () => {
  const logs: string[] = []
  const { f, svc } = service({ log: (l) => logs.push(l) })
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.attach = async () => {
    // Only what orca answers as a failure is a refusal.
    throw new OrcaRpcError('emulator.attach', 'emulator_not_supported', 'not supported')
  }
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)).toMatchObject({ code: 'android_boot_refused', message: BOOT_MESSAGE })
  // Only the orca code is kept as the reason for the refusal.
  expect(logs).toContain('Android start refused: OrcaRpcError/emulator_not_supported')
})

test('android attach timeout is not reported as refusal', async () => {
  // Measured: Pitter's RPC limit is shorter than orca's wait for the boot, so android_boot_refused appeared after 16 seconds. No answer is not a refusal.
  const { f, svc } = service()
  f.state.devices = [{ backend: 'android', id: 'Pixel_9', name: 'Pixel 9', state: 'shutdown' }]
  f.state.attach = async () => {
    throw new Error('Timed out waiting for the remote Orca runtime to respond.')
  }
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)?.code).toBe('open_failed')
})

/** An AVD that is booting: adb sees it but sys.boot_completed is still empty. */
function bootingAndroid(f: ReturnType<typeof deviceFakes>, readyAfter: number) {
  bootedAndroid(f)
  let polls = 0
  f.state.shellOut = (_serial, cmd) => {
    if (cmd !== 'getprop sys.boot_completed') return ''
    return ++polls > readyAfter ? '1\n' : '\n'
  }
  return { polls: () => polls }
}

test('android waits for boot_completed before scrcpy', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  const boot = bootingAndroid(f, 3)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(boot.polls()).toBe(1)
  expect(f.callsOf('startScrcpy')).toHaveLength(0)
  expect(lastStatus(v)?.state).toBe('starting')
  // It looks again every second.
  await vi.advanceTimersByTimeAsync(2_000)
  expect(boot.polls()).toBe(3)
  expect(lastStatus(v)?.state).toBe('starting')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(boot.polls()).toBe(4)
  expect(f.callsOf('startScrcpy')).toHaveLength(1)
  expect(lastStatus(v)?.state).toBe('live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
})

test('android boot wait gives up after 180s with boot_timeout', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootingAndroid(f, Infinity)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(178_000)
  expect(lastStatus(v)?.state).toBe('starting')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(lastStatus(v)).toMatchObject({
    state: 'error',
    code: 'boot_timeout',
    message: 'Timed out waiting for the emulator to start',
  })
  expect(f.callsOf('startScrcpy')).toHaveLength(0)
})

test('closing the session stops the boot wait', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  const boot = bootingAndroid(f, Infinity)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(2_500)
  const seen = boot.polls()
  svc.closeAll()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(boot.polls()).toBe(seen)
  expect(f.callsOf('startScrcpy')).toHaveLength(0)
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
})

test('boot wait with adb server gone reports adb_not_running', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootingAndroid(f, Infinity)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(1_500)
  f.state.adbError = new TunnelOpenError('destination_error', 'closed')
  await vi.advanceTimersByTimeAsync(1_500)
  expect(lastStatus(v)).toMatchObject({ state: 'error', code: 'adb_not_running' })
})

test('android back uses keycode 4', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  const s = f.scrcpys[0]!
  await svc.input(id, { type: 'button', name: 'back' })
  await svc.input(id, { type: 'button', name: 'home' })
  await svc.input(id, { type: 'button', name: 'lock' })
  await svc.input(id, { type: 'key', key: 'enter' })
  await svc.input(id, { type: 'key', key: 'arrowLeft' })
  await svc.input(id, { type: 'text', text: 'hi' })
  await svc.input(id, { type: 'touch', phase: 'end', x: 0.1, y: 0.9 })
  await svc.input(id, { type: 'rotate' })
  expect(s.keys).toEqual([4, 3, 26, 66, 21])
  expect(s.texts).toEqual(['hi'])
  expect(s.touches).toEqual([['up', 0.1, 0.9]])
  expect(f.callsOf('shell').filter((c) => c[1] !== 'getprop sys.boot_completed')).toEqual([
    ['emulator-5554', 'settings put system accelerometer_rotation 0'],
    ['emulator-5554', 'settings put system user_rotation 1'],
  ])
})

test('shutdown calls emulator.shutdown for ios', async () => {
  const { f, svc } = service()
  await svc.shutdown('h1', 'ios:U1')
  expect(f.callsOf('shutdown')).toEqual([['U1']])
  expect(f.calls.some((c) => c.method === 'kill')).toBe(false)
})

test('shutdown asks orca to power off android', async () => {
  // orca emulator.shutdown turns it off on that device with `adb emu kill`. Measured: turning it off with `reboot -p` over the tunnel adb made quickboot
  // save the state in the middle of shutting down, and the next boot read that snapshot and got stuck at adb offline.
  const { f, svc } = service()
  bootedAndroid(f)
  await svc.shutdown('h1', 'android:Pixel_9')
  expect(f.callsOf('shutdown')).toEqual([['Pixel_9']])
  expect(f.callsOf('shell')).toEqual([])
})

test('android shutdown falls back to adb reboot -p when orca refuses', async () => {
  const logs: string[] = []
  const { f, svc } = service({ log: (l) => logs.push(l) })
  bootedAndroid(f)
  f.state.shutdownError = new OrcaRpcError('emulator.shutdown', 'emulator_sdk_not_found', 'Android SDK not found')
  await svc.shutdown('h1', 'android:Pixel_9')
  expect(f.callsOf('shell')).toEqual([['emulator-5554', 'reboot -p']])
  expect(logs).toContain(
    'Android off: orca refused (OrcaRpcError/emulator_sdk_not_found), turned off with adb over the tunnel',
  )
})

test('a real phone is not turned off even when orca refuses', async () => {
  const { f, svc } = service()
  f.state.adbDevices = [{ serial: 'R3CX', state: 'device' }]
  f.state.shutdownError = new OrcaRpcError('emulator.shutdown', 'emulator_error', 'not an emulator')
  await expect(svc.shutdown('h1', 'android:R3CX')).rejects.toMatchObject({ code: 'physical_device' })
  expect(f.callsOf('shell').some((c) => String(c[1]).includes('reboot'))).toBe(false)
  // An emulator attached over the network is recognized by the device values and turned off.
  f.state.shellOut = (_s, cmd) => (cmd.includes('qemu') ? '1\n\n' : '')
  await svc.shutdown('h1', 'android:R3CX')
  expect(f.callsOf('shell').at(-1)).toEqual(['R3CX', 'reboot -p'])
})

test('lifts the finger when the last screen leaves while it is being turned off', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const [a, b] = [fakeViewer(), fakeViewer()]
  const [leaveA, leaveB] = [svc.attachViewer(id, a.viewer), svc.attachViewer(id, b.viewer)]
  await until(() => lastStatus(a)?.state === 'live', 'live')
  await svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
  await svc.input(id, { type: 'touch', phase: 'move', x: 0.5, y: 0.4 })
  leaveA()
  expect(f.scrcpys[0]!.touches).toHaveLength(2)
  leaveB()
  await until(() => f.scrcpys[0]!.touches.length === 3, 'lifted')
  expect(f.scrcpys[0]!.touches[2]).toEqual(['up', 0.5, 0.4])
})

test('tells the screen about text copied on the device, and whether it is a real phone', async () => {
  const { f, svc } = service()
  f.state.adbDevices = [{ serial: 'R3CX', state: 'device' }]
  f.state.attach = async (p) => ({
    backend: 'android',
    deviceId: p.device,
    serial: 'R3CX',
    streamPort: null,
    streamPath: null,
    inputPath: null,
    codec: 'h264',
  })
  const id = await svc.open('h1', 'android:R3CX', false)
  const v = fakeViewer()
  const copied: string[] = []
  svc.attachViewer(id, { ...v.viewer, copied: (t) => void copied.push(t) })
  await until(() => lastStatus(v)?.state === 'live', 'live')
  expect(lastStatus(v)).toMatchObject({ physical: true })
  f.scrcpys[0]!.copy('copied text')
  expect(copied).toEqual(['copied text'])
  await svc.input(id, { type: 'text', text: 'a\nb', paste: true })
  await svc.input(id, { type: 'key', key: 'home', shift: true })
  await svc.input(id, { type: 'button', name: 'recents' })
  expect(f.scrcpys[0]!.pasted).toEqual(['a\nb'])
  expect(f.scrcpys[0]!.keys).toEqual([[122, 'shift'], 187])
})

test('the list carries the OS, real phones, starting devices and the reason a device cannot be opened', async () => {
  const { f, svc } = service()
  f.state.devices = [
    { backend: 'ios', id: 'U1', name: 'iPhone', state: 'booting', os: 'iOS 27.2', lastUsedAt: '2026-12-01T00:00:00Z' },
    { backend: 'ios', id: 'U2', name: 'Old iPhone', state: 'shutdown', unavailable: 'no runtime' },
    { backend: 'android', id: 'R3CX', name: 'Phone', state: 'booted', physical: true },
  ]
  const { devices } = await svc.list('h1')
  expect(devices).toMatchObject([
    { state: 'booting', os: 'iOS 27.2', lastUsedAt: '2026-12-01T00:00:00Z' },
    { unavailable: 'no runtime' },
    { physical: true, state: 'booted' },
  ])
})

test('android shutdown timeout from orca is not retried through adb', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.shutdownError = new Error('Timed out waiting for the remote Orca runtime to respond.')
  await expect(svc.shutdown('h1', 'android:Pixel_9')).rejects.toThrow(/Timed out/)
  expect(f.callsOf('shell')).toEqual([])
})

test('shutdown of android that is not running fails', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.shutdownError = new OrcaRpcError('emulator.shutdown', 'emulator_device_not_found', 'not running')
  await expect(svc.shutdown('h1', 'android:Other_AVD')).rejects.toBeInstanceOf(DeviceNotRunning)
  expect(f.callsOf('shell')).toEqual([])
})

test('bad device id is rejected', async () => {
  const { svc } = service()
  await expect(svc.open('h1', 'windows:x', false)).rejects.toThrow(/device id/i)
})

test('tunnel drop during android start reconnects without error', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  let fail!: (e: Error) => void
  f.state.scrcpyHold = new Promise<void>((_ok, j) => (fail = j))
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  expect(f.callsOf('startScrcpy')).toHaveLength(1)
  f.tunnels[0]!.drop()
  expect(lastStatus(v)?.state).toBe('reconnecting')
  // A start over a broken tunnel that ends with an ordinary error is not overwritten with error.
  fail(new Error('stream closed'))
  await vi.advanceTimersByTimeAsync(10_000)
  expect(lastStatus(v)?.state).toBe('live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
  expect(f.scrcpys.filter((s) => !s.closed)).toHaveLength(1)
  expect(f.callsOf('startScrcpy')).toHaveLength(2)
})

test('tunnel drop during held android start that later succeeds keeps one stream', async () => {
  vi.useFakeTimers()
  const { f, svc } = service()
  bootedAndroid(f)
  let ok!: () => void
  f.state.scrcpyHold = new Promise<void>((r) => (ok = r))
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await vi.advanceTimersByTimeAsync(10)
  f.tunnels[0]!.drop()
  ok()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(lastStatus(v)?.state).toBe('live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
  expect(f.scrcpys.filter((s) => !s.closed)).toHaveLength(1)
})

test('tunnel drop while mjpeg response is pending reconnects', async () => {
  const { f, svc, sim } = await ios()
  sim.ctl.hold = true
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => sim.ctl.requests > 0, 'MJPEG request')
  f.tunnels[0]!.drop()
  expect(lastStatus(v)?.state).toBe('reconnecting')
  sim.ctl.hold = false
  await until(() => lastStatus(v)?.state === 'live', 'live')
  expect(v.statuses.some((s) => s.state === 'error')).toBe(false)
  expect(f.callsOf('attach')).toHaveLength(2)
})

test('ios start times out after 10s', async () => {
  const { svc, sim } = await ios()
  sim.ctl.hold = true
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  for (let i = 0; i < 2000 && sim.ctl.requests === 0; i++) await new Promise((r) => setImmediate(r))
  expect(sim.ctl.requests).toBe(1)
  await vi.advanceTimersByTimeAsync(9_000)
  expect(lastStatus(v)?.state).toBe('starting')
  await vi.advanceTimersByTimeAsync(1_500)
  expect(lastStatus(v)).toMatchObject({ state: 'error', code: 'open_failed' })
})

test('raw start error text does not reach the screen', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  f.state.scrcpyHold = Promise.reject(new Error('device emulator-5554 not found'))
  const id = await svc.open('h1', 'android:Pixel_9', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'error', 'error')
  expect(lastStatus(v)?.code).toBe('open_failed')
  expect(JSON.stringify(v.statuses)).not.toContain('emulator-5554')
})

test('open failure log names the cause kind but no raw text', async () => {
  const logs: string[] = []
  const causes: Error[] = [
    new AdbError("device 'emulator-5554' not found", 'FAIL'),
    Object.assign(new Error('ENOENT: no such file or directory, open /Users/someone/krill/vendor/jar'), {
      code: 'ENOENT',
    }),
    new OrcaRpcError('emulator.attach', 'emulator_not_found', 'No device U-SECRET'),
    new Error('emulator-5554 went away'),
  ]
  for (const cause of causes) {
    const { f, svc } = service({ log: (l) => logs.push(l) })
    bootedAndroid(f)
    f.state.scrcpyHold = Promise.reject(cause)
    const id = await svc.open('h1', 'android:Pixel_9', false)
    const v = fakeViewer()
    svc.attachViewer(id, v.viewer)
    await until(() => lastStatus(v)?.state === 'error', 'error')
  }
  const fails = logs.filter((l) => l.startsWith('could not open device screen'))
  expect(fails).toEqual([
    'could not open device screen: android open_failed (AdbError/FAIL)',
    'could not open device screen: android open_failed (Error/ENOENT)',
    'could not open device screen: android open_failed (OrcaRpcError/emulator_not_found)',
    'could not open device screen: android open_failed (Error)',
  ])
  for (const secret of ['emulator-5554', '/Users', 'U-SECRET']) expect(logs.join('\n')).not.toContain(secret)
})

test('ios input without input ws reports input_failed once', async () => {
  const { f, svc, sim } = await ios()
  f.state.attach = async (p) => ({ ...sim.attach(p.device), inputPath: null })
  const id = await svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  await expect(svc.input(id, { type: 'touch', phase: 'begin', x: 0, y: 0 })).rejects.toMatchObject({
    code: 'input_failed',
  })
  // The same state is told only once.
  await expect(svc.input(id, { type: 'touch', phase: 'end', x: 0, y: 0 })).resolves.toBeUndefined()
  await expect(svc.input(id, { type: 'key', key: 'enter' })).resolves.toBeUndefined()
})

/** One screen attached to a simulator that gives H.264, in the live state. */
async function videoIos() {
  const t = await ios()
  t.sim.ctl.h264 = true
  const id = await t.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  t.svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.state === 'live', 'live')
  return { ...t, id, v }
}
const kinds = (v: ReturnType<typeof fakeViewer>) => v.frames.map((b) => frameOf(b).kind)

test('iOS is received as H.264 and passed on as Annex-B, and a late screen starts from the last keyframe', async () => {
  const { svc, sim, id, v } = await videoIos()
  expect(sim.ctl.requests).toBe(0)
  sim.video(avcc(4, 9), avcc(1), avcc(2, 5), avcc(3, 6))
  await until(() => v.frames.length === 3, 'three pieces')
  // The JPEG (4) that comes first is dropped.
  expect(kinds(v)).toEqual([2, 3, 4])
  const [config, key] = v.frames.map((b) => frameOf(b))
  expect([...config!.data.subarray(0, 6)]).toEqual([0, 0, 0, 1, 0x27, 0x64])
  expect([...key!.data]).toEqual([0, 0, 0, 1, 5, 5, 5, 5])
  expect(lastStatus(v)).toMatchObject({ state: 'live', width: 1206, height: 2622 })
  const late = fakeViewer()
  svc.attachViewer(id, late.viewer)
  expect(kinds(late)).toEqual([2, 3, 4])
})

test('a screen that cannot decode H.264 gets JPEG, and the others get H.264', async () => {
  const { svc, sim, id, v } = await videoIos()
  const old = fakeViewer()
  const leave = svc.attachViewer(id, old.viewer)
  svc.want(id, old.viewer, 'jpeg')
  await until(() => sim.clients.length === 1, 'JPEG connection')
  sim.video(avcc(1), avcc(2, 1))
  await until(() => v.frames.length === 2, 'H.264')
  const told = v.statuses.length
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => old.frames.length === 1, 'JPEG')
  expect(kinds(old)).toEqual([1])
  expect(kinds(v)).toEqual([2, 3])
  // Even when the two pictures differ in size, the state does not alternate.
  expect(v.statuses.length).toBe(told)
  const closed = new Promise((r) => sim.clients[0]!.once('close', r))
  leave()
  await closed
})

test('a screen that did not say it can receive H.264 (an old phone) gets JPEG from the start', async () => {
  const { svc, sim, id, v } = await videoIos()
  sim.video(avcc(1), avcc(2, 1))
  await until(() => v.frames.length === 2, 'H.264')
  const old = fakeViewer()
  svc.attachViewer(id, { ...old.viewer, h264: false })
  await until(() => sim.clients.length === 1, 'JPEG connection')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => old.frames.length === 1, 'JPEG')
  sim.video(avcc(3, 2))
  await until(() => v.frames.length === 3, 'H.264 pieces')
  expect(kinds(old)).toEqual([1])
  expect(kinds(v)).toEqual([2, 3, 4])
})

test('starts with JPEG even when an old phone attaches first', async () => {
  const t = await ios()
  t.sim.ctl.h264 = true
  const id = await t.svc.open('h1', 'ios:U1', false)
  const old = fakeViewer()
  t.svc.attachViewer(id, { ...old.viewer, h264: false })
  await until(() => t.sim.clients.length === 1, 'JPEG connection')
  await t.sim.push(fakeJpeg(300, 600, 1))
  await until(() => old.frames.length > 0, 'JPEG')
  expect(new Set(kinds(old))).toEqual(new Set([1]))
  expect(lastStatus(old)?.state).toBe('live')
})

test('when H.264 breaks or has a wrong format it continues as JPEG, and when that fails too it is disconnected', async () => {
  const { sim, v } = await videoIos()
  sim.video(Buffer.from([0, 0, 0, 1, 9]))
  await until(() => sim.clients.length === 1, 'JPEG connection')
  await sim.push(fakeJpeg(300, 600, 1))
  await until(() => v.frames.length === 1, 'JPEG')
  expect(kinds(v)).toEqual([1])
  expect(v.statuses.some((s) => s.state === 'disconnected')).toBe(false)
  sim.endStreams()
  await until(() => lastStatus(v)?.state === 'disconnected', 'disconnected')
})

test('asking for a keyframe attaches again, and a screen that keeps falling behind is switched to JPEG', async () => {
  const { svc, sim, id, v } = await videoIos()
  for (let i = 1; i <= 3; i++) {
    sim.video(avcc(1), avcc(2, i))
    await until(() => v.frames.length >= i * 2, 'keyframe')
    svc.want(id, v.viewer, 'key')
    await until(() => sim.videos.length === i + 1, 'new connection')
  }
  sim.video(avcc(1), avcc(2, 4))
  await until(() => kinds(v).filter((k) => k === 3).length >= 4, 'keyframe')
  svc.want(id, v.viewer, 'key')
  await until(() => sim.clients.length === 1, 'JPEG connection')
  expect(lastStatus(v)?.state).toBe('live')
})

test('tells when Device Hub intercepts the input, and withdraws it at the next press once released', async () => {
  const t = await ios()
  t.f.state.blocked = true
  const id = await t.svc.open('h1', 'ios:U1', false)
  const v = fakeViewer()
  t.svc.attachViewer(id, v.viewer)
  await until(() => lastStatus(v)?.blocked, 'blocked')
  t.f.state.blocked = false
  const now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now + INPUT_CHECK_MS + 1)
  try {
    await t.svc.input(id, { type: 'touch', phase: 'begin', x: 0.5, y: 0.5 })
  } finally {
    vi.mocked(Date.now).mockRestore()
  }
  await until(() => lastStatus(v)?.state === 'live' && !lastStatus(v)?.blocked, 'released')
})

test('characters typed on the keyboard go to Android together with the pressed spot', async () => {
  const { f, svc } = service()
  bootedAndroid(f)
  const id = await svc.open('h1', 'android:Pixel_9', false)
  await until(() => svc.status(id)?.state === 'live', 'live')
  await svc.input(id, { type: 'text', text: 'A', code: 'KeyA', shift: true })
  await svc.input(id, { type: 'text', text: '가' })
  await svc.input(id, { type: 'text', text: 'a', code: 'KeyA', paste: true })
  const s = f.scrcpys[0]!
  expect(s.typed).toEqual([['A', 'KeyA', true]])
  expect([s.texts, s.pasted]).toEqual([['가'], ['a']])
})

test('passes iOS runtimes, their availability and the Android AVD distinction to the device picker', async () => {
  const { f, svc } = service()
  f.state.devices = [
    {
      backend: 'ios',
      id: 'U1',
      name: 'iPhone 16',
      state: 'shutdown',
      os: 'iOS 26.0',
      unavailable: '',
    },
    { backend: 'android', id: 'Pixel_9', name: 'Pixel_9', state: 'shutdown', avd: true },
  ]
  const list = await svc.list('h1')
  expect(list.devices[0]).toMatchObject({ unavailable: '', os: 'iOS 26.0' })
  expect(list.devices[1]).toMatchObject({ avd: true })
})
