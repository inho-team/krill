import * as z from 'zod'
import { expectShape, UnexpectedOrcaResponse } from './expect-shape.js'
import { OrcaRpcError } from './errors.js'
import { orca } from './orca-runtime.js'
import { callOrca, type CallOptions, type OrcaConnection } from './rpc.js'

export type OrcaEmuBackend = 'ios' | 'android'
export type OrcaEmuOrientation = 'portrait' | 'portrait_upside_down' | 'landscape_left' | 'landscape_right'
export type OrcaEmuDevice = {
  backend: OrcaEmuBackend
  id: string
  name: string
  state: 'booted' | 'booting' | 'shutdown' | string
  /** OS name and version. */
  os?: string
  /** An emulator whose name is its AVD name. */
  avd?: true
  /** A real phone connected through adb. */
  physical?: true
  lastUsedAt?: string
  /** Why it cannot be opened (an empty string means orca gave no reason). */
  unavailable?: string
}
export type OrcaEmuAvailability = {
  platform: string
  /** iOS simulators can be used (simctl and serve-sim work, and there is a device). Same as orca `available`. */
  iosReady: boolean
  android: { sdkFound: boolean; message?: string }
  message: string
}
export type OrcaEmuAttach = {
  backend: OrcaEmuBackend
  deviceId: string
  /** Android adb serial (from `scrcpy://<serial>`). null for iOS. */
  serial: string | null
  /** serve-sim port for iOS. null for Android (received directly over adb). */
  streamPort: number | null
  streamPath: string | null
  inputPath: string | null
  codec: 'mjpeg' | 'h264'
}

const AvailabilityShape = z
  .object({
    platform: z.string(),
    available: z.boolean(),
    android: z.object({ sdkFound: z.boolean(), message: z.string().optional() }).passthrough(),
    message: z.string(),
  })
  .passthrough()

const DeviceShape = z
  .object({
    backend: z.enum(['ios', 'android']),
    id: z.string(),
    name: z.string(),
    state: z.string(),
    /** Runtime identifier for iOS; 'emulator' | 'device' | 'avd' for Android. */
    detail: z.string().optional(),
    isAvailable: z.boolean().optional(),
    availabilityError: z.string().optional(),
    lastUsedAt: z.string().optional(),
    osVersion: z.string().optional(),
    apiLevel: z.string().optional(),
  })
  .passthrough()

// orca answers with {attached, info:{...}}. The flat shape is accepted too.
const InfoShape = z
  .object({
    deviceUdid: z.string().optional(),
    wsUrl: z.string().optional(),
    streamUrl: z.string().optional(),
    streamCodec: z.enum(['mjpeg', 'h264']).optional(),
    backend: z.enum(['ios', 'android']).optional(),
  })
  .passthrough()
const AttachShape = z
  .object({ attached: z.boolean().optional(), info: InfoShape.optional() })
  .passthrough()
  .refine((v) => v.info !== undefined || 'streamUrl' in v || 'deviceUdid' in v, { message: 'no info' })

const M = {
  availability: 'emulator.availability',
  listDevices: 'emulator.listDevices',
  attach: 'emulator.attach',
} as const

export function parseAvailability(raw: unknown): OrcaEmuAvailability {
  const a = expectShape(M.availability, raw, AvailabilityShape)
  return {
    platform: a.platform,
    iosReady: a.available,
    android: { sdkFound: a.android.sdkFound, ...(a.android.message ? { message: a.android.message } : {}) },
    message: a.message,
  }
}

export function parseDevices(raw: unknown): OrcaEmuDevice[] {
  return expectShape(M.listDevices, raw, z.array(DeviceShape)).map((d) => ({
    backend: d.backend,
    id: d.id,
    name: d.name,
    state: d.state,
    ...osOf(d),
    ...(d.backend === 'android' ? kindOf(d.detail) : {}),
    ...(d.lastUsedAt ? { lastUsedAt: d.lastUsedAt } : {}),
    ...(d.isAvailable === false ? { unavailable: d.availabilityError ?? '' } : {}),
  }))
}

const kindOf = (detail: string | undefined): Pick<OrcaEmuDevice, 'avd' | 'physical'> => {
  if (detail === 'device') return { physical: true }
  return detail === 'avd' || detail === 'emulator' ? { avd: true } : {}
}

function osOf(d: z.infer<typeof DeviceShape>): { os?: string } {
  if (d.backend === 'ios') {
    // com.apple.CoreSimulator.SimRuntime.iOS-27-2 → iOS 27.2
    const m = /SimRuntime\.([A-Za-z]+)-([\d-]+)$/.exec(d.detail ?? '')
    return m ? { os: `${m[1]} ${m[2]!.replaceAll('-', '.')}` } : {}
  }
  const os = [d.osVersion && `Android ${d.osVersion}`, d.apiLevel && `API ${d.apiLevel}`].filter(Boolean).join(' · ')
  return os ? { os } : {}
}

/** One log line. For lines whose format it does not recognize, orca gives only message. */
const LogEntryShape = z.object({
  timestamp: z.string().optional(),
  level: z.string().optional(),
  tag: z.string().optional(),
  message: z.string(),
})
export type OrcaLogEntry = { timestamp?: string; level?: string; tag?: string; message: string }

export function parseLogcat(raw: unknown): OrcaLogEntry[] {
  return expectShape('emulator.logcat', raw, z.array(LogEntryShape)).map((e) => ({
    ...(e.timestamp ? { timestamp: e.timestamp } : {}),
    ...(e.level ? { level: e.level } : {}),
    ...(e.tag ? { tag: e.tag } : {}),
    message: e.message,
  }))
}

/** serve-sim addresses may only be loopback http(s)/ws(s). The tunnel destination is only a port, so a different host is refused. */
function loopbackUrl(raw: unknown, value: string, field: string, protocols: string[]): URL {
  let url: URL | undefined
  try {
    url = new URL(value)
  } catch {
    // Refused together below.
  }
  if (!url || !protocols.includes(url.protocol) || url.hostname !== '127.0.0.1' || !url.port) {
    throw new UnexpectedOrcaResponse(M.attach, raw, [
      { code: 'custom', path: [field], message: 'not a loopback address (127.0.0.1:port)', input: value },
    ])
  }
  return url
}

export function parseAttach(raw: unknown, requested: OrcaEmuBackend): OrcaEmuAttach {
  const top = expectShape(M.attach, raw, AttachShape)
  const info = top.info ?? (top as unknown as z.infer<typeof InfoShape>)
  const backend = info.backend ?? requested
  const deviceId = info.deviceUdid
  if (!deviceId)
    throw new UnexpectedOrcaResponse(M.attach, raw, [
      { code: 'custom', path: ['info', 'deviceUdid'], message: 'no device id', input: undefined },
    ])
  if (top.attached === false)
    throw new UnexpectedOrcaResponse(M.attach, raw, [
      { code: 'custom', path: ['attached'], message: 'could not attach (attached=false)', input: false },
    ])
  if (backend === 'android') {
    // For Android, orca gives streamUrl `scrcpy://<serial>` and wsUrl ''. The screen is received directly over adb.
    const m = /^scrcpy:\/\/([^/\s]+)$/.exec(info.streamUrl ?? '')
    if (!m || (info.wsUrl ?? '') !== '')
      throw new UnexpectedOrcaResponse(M.attach, raw, [
        {
          code: 'custom',
          path: ['info', 'streamUrl'],
          message: 'not in the scrcpy://<serial> format',
          input: info.streamUrl,
        },
      ])
    return { backend, deviceId, serial: m[1]!, streamPort: null, streamPath: null, inputPath: null, codec: 'h264' }
  }
  if (!info.streamUrl)
    throw new UnexpectedOrcaResponse(M.attach, raw, [
      { code: 'custom', path: ['info', 'streamUrl'], message: 'no screen address', input: undefined },
    ])
  const stream = loopbackUrl(raw, info.streamUrl, 'streamUrl', ['http:', 'https:'])
  let inputPath: string | null = null
  if (info.wsUrl) {
    const ws = loopbackUrl(raw, info.wsUrl, 'wsUrl', ['ws:', 'wss:'])
    if (ws.port !== stream.port)
      throw new UnexpectedOrcaResponse(M.attach, raw, [
        { code: 'custom', path: ['wsUrl'], message: 'the screen and input ports differ', input: info.wsUrl },
      ])
    inputPath = ws.pathname
  }
  return {
    backend,
    deviceId,
    serial: null,
    streamPort: Number(stream.port),
    streamPath: stream.pathname,
    inputPath,
    codec: info.streamCodec ?? (stream.pathname.endsWith('.mjpeg') ? 'mjpeg' : 'h264'),
  }
}

/**
 * Limit (ms) for the attach RPC. orca starts a stopped AVD and waits for the boot to finish inside attach (ANDROID_AVD_BOOT_TIMEOUT_MS, 180 seconds).
 * Same value as orca's EMULATOR_ATTACH_RPC_TIMEOUT_MS (shared/emulator/emulator-attach-timeouts.ts), so that orca's own error arrives first.
 */
export const EMULATOR_ATTACH_RPC_TIMEOUT_MS = 240_000

/** Whether the whole text can be typed on a US keyboard. */
export const isUSKeyboardText = (text: string): boolean => orca.isUSKeyboardText(text)

/** Wraps the text so that orca `parseServeSimCommandArgs` reads it as one argument. There is no escape, so each quote is wrapped in the other kind of quote and joined. */
export function quoteServeSimArg(text: string): string {
  return (text.match(/"+|[^"]+/g) ?? ['']).map((p) => (p.startsWith('"') ? `'${p}'` : `"${p}"`)).join('')
}

/** Device Hub intercepts the input, so it does not arrive. */
export const EMULATOR_INPUT_BLOCKED = 'emulator_input_blocked'

const target = (device: string) => ({ device })
const call = (conn: OrcaConnection, method: string, params: unknown, opts?: CallOptions) =>
  opts ? callOrca(conn, method, params, z.unknown(), opts) : callOrca(conn, method, params, z.unknown())

// attach does not pass a worktree, and there is no kill at all (user decision).
export const orcaEmulator = {
  availability: async (conn: OrcaConnection): Promise<OrcaEmuAvailability> =>
    parseAvailability(await call(conn, M.availability, {})),
  listDevices: async (conn: OrcaConnection): Promise<OrcaEmuDevice[]> =>
    parseDevices(await call(conn, M.listDevices, {})),
  attach: async (
    conn: OrcaConnection,
    p: { device: string; backend: OrcaEmuBackend; timeoutMs?: number },
  ): Promise<OrcaEmuAttach> =>
    parseAttach(
      await call(
        conn,
        M.attach,
        { device: p.device, backend: p.backend },
        { timeoutMs: p.timeoutMs ?? EMULATOR_ATTACH_RPC_TIMEOUT_MS },
      ),
      p.backend,
    ),
  shutdown: async (conn: OrcaConnection, device: string): Promise<void> => {
    await call(conn, 'emulator.shutdown', target(device))
  },
  button: async (conn: OrcaConnection, device: string, name: string): Promise<void> => {
    await call(conn, 'emulator.button', { ...target(device), name })
  },
  rotate: async (conn: OrcaConnection, device: string, orientation: OrcaEmuOrientation): Promise<void> => {
    await call(conn, 'emulator.rotate', { ...target(device), orientation })
  },
  type: async (conn: OrcaConnection, device: string, text: string): Promise<void> => {
    await call(conn, 'emulator.type', { ...target(device), text })
  },
  /**
   * Pastes into an iOS text field. To paste characters that are not on a US keyboard, `emulator.type` requires a session attached to a worktree.
   * Pitter attaches without a worktree, so it calls the serve-sim command that does the same thing.
   */
  paste: async (conn: OrcaConnection, device: string, text: string): Promise<void> => {
    // Text starting with a hyphen would be read as a command option, so only the hyphens are typed on the keyboard first.
    const dashes = /^-*/.exec(text)![0]
    if (dashes) await call(conn, 'emulator.type', { ...target(device), text: dashes })
    const rest = text.slice(dashes.length)
    if (rest) await call(conn, 'emulator.exec', { ...target(device), command: `paste ${quoteServeSimArg(rest)}` })
  },
  /**
   * Whether Xcode's Device Hub intercepted this simulator's input. `emulator.checkInput` only looks at sessions attached to a worktree,
   * so this pastes empty text with `emulator.type`, which runs the same check first. No input is sent.
   */
  inputBlocked: async (conn: OrcaConnection, device: string): Promise<boolean> => {
    try {
      await call(conn, 'emulator.type', { ...target(device), text: '', paste: true })
      return false
    } catch (e) {
      if (!(e instanceof OrcaRpcError)) throw e
      // Past the check, it is refused because there is no session to send the text to (emulator_no_active).
      return e.code === EMULATOR_INPUT_BLOCKED
    }
  },
  /** Recent Android logs. orca refuses this for iOS. */
  logcat: async (conn: OrcaConnection, device: string, lines: number): Promise<OrcaLogEntry[]> =>
    parseLogcat(await call(conn, 'emulator.logcat', { ...target(device), lines })),
}
export type OrcaEmulator = typeof orcaEmulator
