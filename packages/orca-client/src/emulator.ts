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
  /** OS 이름과 버전. */
  os?: string
  /** 이름이 AVD 이름인 에뮬레이터. */
  avd?: true
  /** adb로 연결한 실제 휴대폰. */
  physical?: true
  lastUsedAt?: string
  /** 열 수 없는 까닭(빈 글이면 orca가 까닭을 주지 않았다). */
  unavailable?: string
}
export type OrcaEmuAvailability = {
  platform: string
  /** iOS 시뮬레이터를 쓸 수 있다(simctl·serve-sim 정상, 기기 있음). orca `available`과 같다. */
  iosReady: boolean
  android: { sdkFound: boolean; message?: string }
  message: string
}
export type OrcaEmuAttach = {
  backend: OrcaEmuBackend
  deviceId: string
  /** Android adb serial(`scrcpy://<serial>`에서). iOS는 null. */
  serial: string | null
  /** iOS는 serve-sim 포트. Android는 null(adb로 직접 받는다). */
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
    /** iOS는 런타임 식별자, Android는 'emulator' | 'device' | 'avd'. */
    detail: z.string().optional(),
    isAvailable: z.boolean().optional(),
    availabilityError: z.string().optional(),
    lastUsedAt: z.string().optional(),
    osVersion: z.string().optional(),
    apiLevel: z.string().optional(),
  })
  .passthrough()

// orca는 {attached, info:{...}}로 답한다. 평평한 모양도 받아 준다.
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
  .refine((v) => v.info !== undefined || 'streamUrl' in v || 'deviceUdid' in v, { message: 'info 없음' })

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

/** 로그 한 줄. 형식을 알아보지 못한 줄은 orca가 message만 준다. */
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

/** serve-sim 주소는 루프백 http(s)/ws(s)만 받는다. 터널 목적지는 포트뿐이므로 호스트가 다르면 거절한다. */
function loopbackUrl(raw: unknown, value: string, field: string, protocols: string[]): URL {
  let url: URL | undefined
  try {
    url = new URL(value)
  } catch {
    // 아래에서 같이 거절한다.
  }
  if (!url || !protocols.includes(url.protocol) || url.hostname !== '127.0.0.1' || !url.port) {
    throw new UnexpectedOrcaResponse(M.attach, raw, [
      { code: 'custom', path: [field], message: '루프백(127.0.0.1:포트) 주소가 아니다', input: value },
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
      { code: 'custom', path: ['info', 'deviceUdid'], message: '기기 id 없음', input: undefined },
    ])
  if (top.attached === false)
    throw new UnexpectedOrcaResponse(M.attach, raw, [
      { code: 'custom', path: ['attached'], message: '붙지 못했다(attached=false)', input: false },
    ])
  if (backend === 'android') {
    // orca는 Android에 streamUrl `scrcpy://<serial>`, wsUrl ''을 준다. 화면은 adb로 직접 받는다.
    const m = /^scrcpy:\/\/([^/\s]+)$/.exec(info.streamUrl ?? '')
    if (!m || (info.wsUrl ?? '') !== '')
      throw new UnexpectedOrcaResponse(M.attach, raw, [
        {
          code: 'custom',
          path: ['info', 'streamUrl'],
          message: 'scrcpy://<serial> 형식이 아니다',
          input: info.streamUrl,
        },
      ])
    return { backend, deviceId, serial: m[1]!, streamPort: null, streamPath: null, inputPath: null, codec: 'h264' }
  }
  if (!info.streamUrl)
    throw new UnexpectedOrcaResponse(M.attach, raw, [
      { code: 'custom', path: ['info', 'streamUrl'], message: '화면 주소 없음', input: undefined },
    ])
  const stream = loopbackUrl(raw, info.streamUrl, 'streamUrl', ['http:', 'https:'])
  let inputPath: string | null = null
  if (info.wsUrl) {
    const ws = loopbackUrl(raw, info.wsUrl, 'wsUrl', ['ws:', 'wss:'])
    if (ws.port !== stream.port)
      throw new UnexpectedOrcaResponse(M.attach, raw, [
        { code: 'custom', path: ['wsUrl'], message: '화면과 입력 포트가 다르다', input: info.wsUrl },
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
 * attach RPC 한도(ms). orca는 꺼진 AVD를 켜고 부팅 완료까지 attach 안에서 기다린다(ANDROID_AVD_BOOT_TIMEOUT_MS 180초).
 * orca의 EMULATOR_ATTACH_RPC_TIMEOUT_MS(shared/emulator/emulator-attach-timeouts.ts)와 같은 값으로, orca 자신의 오류가 먼저 오게 한다.
 */
export const EMULATOR_ATTACH_RPC_TIMEOUT_MS = 240_000

/** 영문 자판으로 모두 칠 수 있는 글인지. */
export const isUSKeyboardText = (text: string): boolean => orca.isUSKeyboardText(text)

/** orca `parseServeSimCommandArgs`가 인자 하나로 읽게 감싼다. 이스케이프가 없어 따옴표마다 다른 따옴표로 감싸 잇는다. */
export function quoteServeSimArg(text: string): string {
  return (text.match(/"+|[^"]+/g) ?? ['']).map((p) => (p.startsWith('"') ? `'${p}'` : `"${p}"`)).join('')
}

/** Device Hub가 입력을 가로채 닿지 않는다. */
export const EMULATOR_INPUT_BLOCKED = 'emulator_input_blocked'

const target = (device: string) => ({ device })
const call = (conn: OrcaConnection, method: string, params: unknown, opts?: CallOptions) =>
  opts ? callOrca(conn, method, params, z.unknown(), opts) : callOrca(conn, method, params, z.unknown())

// attach에는 worktree를 넘기지 않고, kill은 아예 두지 않는다(사용자 결정).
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
   * iOS 글 칸에 붙여 넣는다. `emulator.type`은 영문 자판에 없는 글자를 붙여 넣을 때 워크트리에 붙은 세션을 요구한다.
   * Pitter는 워크트리 없이 붙으므로 같은 일을 하는 serve-sim 명령을 부른다.
   */
  paste: async (conn: OrcaConnection, device: string, text: string): Promise<void> => {
    // 줄표로 시작하는 글은 명령의 선택 항목으로 읽혀서 줄표만 먼저 자판으로 친다.
    const dashes = /^-*/.exec(text)![0]
    if (dashes) await call(conn, 'emulator.type', { ...target(device), text: dashes })
    const rest = text.slice(dashes.length)
    if (rest) await call(conn, 'emulator.exec', { ...target(device), command: `paste ${quoteServeSimArg(rest)}` })
  },
  /**
   * Xcode의 Device Hub가 이 시뮬레이터의 입력을 가로챘는지. `emulator.checkInput`은 워크트리에 붙은 세션만 보므로,
   * 같은 확인을 먼저 하는 `emulator.type`에 빈 글을 붙여 넣는다. 입력은 가지 않는다.
   */
  inputBlocked: async (conn: OrcaConnection, device: string): Promise<boolean> => {
    try {
      await call(conn, 'emulator.type', { ...target(device), text: '', paste: true })
      return false
    } catch (e) {
      if (!(e instanceof OrcaRpcError)) throw e
      // 확인을 지나면 글을 보낼 세션이 없다고 거절한다(emulator_no_active).
      return e.code === EMULATOR_INPUT_BLOCKED
    }
  },
  /** Android의 최근 로그. orca는 iOS에서 거절한다. */
  logcat: async (conn: OrcaConnection, device: string, lines: number): Promise<OrcaLogEntry[]> =>
    parseLogcat(await call(conn, 'emulator.logcat', { ...target(device), lines })),
}
export type OrcaEmulator = typeof orcaEmulator
