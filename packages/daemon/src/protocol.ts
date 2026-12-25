import { WindowsShell, PosixProfile, WslDistro, ShellPath } from '@pitter/protocol'
import * as z from 'zod'

/** 데몬이 여는 로컬 포트. `tailscale serve`가 테일넷에 같은 포트로 내보낸다. */
export const DAEMON_PORT = 47810
/** 데몬 파일의 SHA-256으로 정하는 버전 */
export const appId = (sha256: string): string => sha256.slice(0, 12)
/** 데몬 파일의 첫 줄에 적힌 번호. 묶음에 든 소스를 마지막으로 바꾼 커밋의 시각(초)이라 클수록 새롭다. */
export function buildOf(data: Uint8Array): number | undefined {
  const head = new TextDecoder().decode(data.subarray(0, 64))
  const found = /^\/\/ krill-daemon build=(\d{1,12})\n/.exec(head)
  return found ? Number(found[1]) : undefined
}
export const CLOSE = { revoked: 4401, restarting: 1012 } as const

export const STATES = ['idle', 'working', 'done', 'blocked', 'error'] as const

/** 터미널에서 도는 에이전트가 스스로 알린 상태. */
export const AgentState = z.object({
  state: z.enum(STATES),
  app: z.string().optional(),
  title: z.string().optional(),
  msg: z.string().optional(),
  /** 이 상태가 된 때(데몬 시각, ms). 글만 바뀌면 그대로다. */
  at: z.number(),
})
export type AgentState = z.infer<typeof AgentState>

export const Session = z.object({
  id: z.string(),
  pid: z.number(),
  cwd: z.string(),
  worktreeId: z.string().optional(),
  shell: z.string(),
  title: z.string(),
  createdAt: z.string(),
  cols: z.number(),
  rows: z.number(),
  alive: z.boolean(),
  exitCode: z.number().optional(),
  gap: z.boolean(),
  /** 나중 버전이 모르는 상태를 보내도 터미널은 계속 쓴다. */
  agent: AgentState.optional().catch(undefined),
})
export type Session = z.infer<typeof Session>

const reqId = z.string().max(100)
const id = z.string().max(100)
const size = { cols: z.number().int(), rows: z.number().int() }

/** 화면 모듈 상태. `permission`은 마지막으로 확인한 값이다. */
export const ScreenInfo = z.object({
  enabled: z.boolean(),
  permission: z.object({ screen: z.boolean(), input: z.boolean() }).optional(),
})
export type ScreenInfo = z.infer<typeof ScreenInfo>

/** Pitter 서버 → 데몬 */
export const ToDaemon = z.discriminatedUnion('type', [
  z.object({
    posix: PosixProfile.optional(),
    wslDistro: WslDistro.optional(),
    windowsShell: WindowsShell.optional(),
    type: z.literal('create'),
    reqId,
    cwd: z.string().min(1).max(4096),
    worktreeId: z.string().max(4096).optional(),
    ...size,
  }),
  z.object({ type: z.literal('attach'), id }),
  z.object({ type: z.literal('detach'), id }),
  z.object({ type: z.literal('input'), id, data: z.string().max(1_000_000) }),
  z.object({ type: z.literal('resize'), reqId, id, ...size }),
  z.object({ type: z.literal('close'), reqId, id }),
])
export type ToDaemon = z.infer<typeof ToDaemon>

/** 데몬 → Pitter 서버 */
export const FromDaemon = z.discriminatedUnion('type', [
  z.object({
    posixShells: z.array(ShellPath).max(128).optional(),
    supportsWslDistro: z.boolean().optional(),
    windowsShells: z.array(WindowsShell).max(5).optional(),
    type: z.literal('hello'),
    v: z.literal(1),
    platform: z.string(),
    /** 지금 도는 버전(appId). 원격으로 업데이트할 수 있는 데몬만 보낸다. */
    app: z.string().optional(),
    /** 지금 도는 파일의 번호(buildOf). 번호가 없는 파일이면 보내지 않는다. */
    build: z.number().optional(),
    /** 터미널을 맡지 않을 때만 `false`를 보낸다. */
    terminals: z.boolean().optional(),
    /** 화면 모듈이 있을 때만 보낸다. */
    screen: ScreenInfo.optional(),
    sessions: z.array(Session),
  }),
  z.object({ type: z.literal('sessions'), sessions: z.array(Session) }),
  z.object({ type: z.literal('screen'), screen: ScreenInfo }),
  z.object({
    type: z.literal('reply'),
    reqId: z.string(),
    ok: z.boolean(),
    session: Session.optional(),
    message: z.string().optional(),
  }),
  z.object({ type: z.literal('snapshot'), id: z.string(), serialized: z.string(), ...size, gap: z.boolean() }),
  z.object({ type: z.literal('data'), id: z.string(), data: z.string() }),
  z.object({ type: z.literal('resized'), id: z.string(), ...size }),
  z.object({ type: z.literal('exit'), id: z.string(), exitCode: z.number().optional() }),
  z.object({ type: z.literal('gone'), id: z.string() }),
])
export type FromDaemon = z.infer<typeof FromDaemon>

/** 사용자가 파일서버에서 맥북 Pitter로 옮겨 붙이는 일회용 코드. */
export type DaemonCode = { address: string; port: number; secret: string }

export const encodeCode = ({ address, port, secret }: DaemonCode): string =>
  `krill-daemon://${address}:${port}/${secret}`

export function decodeCode(text: string): DaemonCode {
  const m = /^krill-daemon:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})\/([\w-]{1,100})$/.exec(text.trim())
  if (!m || Number(m[2]) > 65535) throw new Error('Pitter 데몬 등록 코드가 아니다')
  return { address: m[1]!, port: Number(m[2]), secret: m[3]! }
}
