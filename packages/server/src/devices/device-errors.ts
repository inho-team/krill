import { AdbError, OrcaRpcError, TunnelOpenError, UnexpectedOrcaResponse } from '@pitter/orca-client'

const BOOT_MESSAGE = '그 기기의 orca에서 에뮬레이터를 켜 주세요'

/**
 * 화면에 보내는 문구는 코드마다 고정한다. orca·adb 원문에는 serial·udid가 섞일 수 있어 화면·로그에 싣지 않는다.
 */
const CLIENT_MESSAGE: Record<string, string> = {
  adb_not_running: BOOT_MESSAGE,
  android_boot_refused: BOOT_MESSAGE,
  stream_unsupported: '이 기기 화면 형식은 지원하지 않습니다',
  stream_failed: '기기 화면 스트림을 받지 못했습니다',
  open_failed: '기기 화면을 열지 못했습니다',
  physical_device: '실제 휴대폰은 여기서 끌 수 없습니다. 휴대폰에서 꺼 주세요',
  boot_timeout: '에뮬레이터가 켜지기를 기다리다 시간이 지났습니다',
  input_failed: '입력을 보내지 못했습니다',
  bad_input: '알 수 없는 입력입니다',
}
export function clientMessage(code: string): string {
  return CLIENT_MESSAGE[code] ?? CLIENT_MESSAGE.open_failed!
}

/** 화면에 상태 코드로 보여 줄 오류. */
export class DeviceError extends Error {
  constructor(readonly code: string) {
    super(clientMessage(code))
    this.name = 'DeviceError'
  }
}
export class DeviceSessionNotFound extends Error {
  constructor() {
    super('기기 화면 세션이 없다')
  }
}
/** 끄려는 Android 에뮬레이터가 켜져 있지 않다(adb에 없다). */
export class DeviceNotRunning extends Error {
  constructor() {
    super('켜진 에뮬레이터를 찾지 못했습니다')
    this.name = 'DeviceNotRunning'
  }
}
export class BadDeviceId extends Error {
  constructor() {
    super('기기 id 형식이 맞지 않다(ios:<id> 또는 android:<id>)')
  }
}

export type Platform = 'ios' | 'android'

export function parseDeviceId(id: string): { platform: Platform; orcaId: string } {
  const m = /^(ios|android):(.+)$/.exec(id)
  if (!m) throw new BadDeviceId()
  return { platform: m[1] as Platform, orcaId: m[2]! }
}

/**
 * 로그에 남길 오류 종류. 원문(message)은 serial·udid·경로가 섞일 수 있어 쓰지 않고,
 * 이름과 고정 식별자(adb 상태, orca 오류 코드·메서드, errno 코드)만 쓴다.
 */
export function errorKind(e: unknown): string {
  if (!(e instanceof Error)) return typeof e
  const name = /^\w{1,40}$/.test(e.name) ? e.name : 'Error'
  const ident = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_.-]{1,60}$/.test(v) ? v : undefined)
  let detail: string | undefined
  if (e instanceof DeviceError) detail = ident(e.code)
  else if (e instanceof AdbError) detail = e.status
  else if (e instanceof OrcaRpcError || e instanceof TunnelOpenError) detail = ident(e.code)
  else if (e instanceof UnexpectedOrcaResponse) detail = ident(e.method)
  else {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^E[A-Z0-9_]{1,30}$/.test(code)) detail = code
  }
  return detail ? `${name}/${detail}` : name
}

/** 터널이 adb 포트를 열지 못했으면(adb 서버가 꺼짐) 안내 오류로 바꾼다. */
export function adbError(e: unknown): Error {
  if (e instanceof TunnelOpenError && e.code === 'destination_error') return new DeviceError('adb_not_running')
  return e as Error
}
