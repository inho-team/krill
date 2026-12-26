import { AgentState, WindowsShell, PosixProfile, WslDistro, ShellPath } from '@pitter/protocol'
import * as z from 'zod'

/** The local port the daemon opens. `tailscale serve` exposes the same port on the tailnet. */
export const DAEMON_PORT = 47810
/** Version derived from the SHA-256 of the daemon file */
export const appId = (sha256: string): string => sha256.slice(0, 12)
/** The number on the first line of the daemon file. It is the time (seconds) of the last commit that changed the bundled sources, so higher is newer. */
export function buildOf(data: Uint8Array): number | undefined {
  const head = new TextDecoder().decode(data.subarray(0, 64))
  const found = /^\/\/ krill-daemon build=(\d{1,12})\n/.exec(head)
  return found ? Number(found[1]) : undefined
}
export const CLOSE = { revoked: 4401, restarting: 1012 } as const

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
  /** Even if a later version sends an unknown state, the terminal keeps working. */
  agent: AgentState.optional().catch(undefined),
})
export type Session = z.infer<typeof Session>

const reqId = z.string().max(100)
const id = z.string().max(100)
const size = { cols: z.number().int(), rows: z.number().int() }

/** Screen module state. `permission` is the last checked value. */
export const ScreenInfo = z.object({
  enabled: z.boolean(),
  permission: z.object({ screen: z.boolean(), input: z.boolean() }).optional(),
})
export type ScreenInfo = z.infer<typeof ScreenInfo>

/** Pitter server → daemon */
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

/** Daemon → Pitter server */
export const FromDaemon = z.discriminatedUnion('type', [
  z.object({
    posixShells: z.array(ShellPath).max(128).optional(),
    supportsWslDistro: z.boolean().optional(),
    windowsShells: z.array(WindowsShell).max(5).optional(),
    type: z.literal('hello'),
    v: z.literal(1),
    platform: z.string(),
    /** The version running now (appId). Sent only by daemons that can be updated remotely. */
    app: z.string().optional(),
    /** The number of the file running now (buildOf). Not sent if the file has no number. */
    build: z.number().optional(),
    /** `false` is sent only when terminals are not handled. */
    terminals: z.boolean().optional(),
    /** Sent only when there is a screen module. */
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
    /** The reason for a failure (DaemonFailure). A string, so a server accepts reasons added later. Older daemons do not send it. */
    failure: z.string().optional(),
  }),
  z.object({ type: z.literal('snapshot'), id: z.string(), serialized: z.string(), ...size, gap: z.boolean() }),
  z.object({ type: z.literal('data'), id: z.string(), data: z.string() }),
  z.object({ type: z.literal('resized'), id: z.string(), ...size }),
  z.object({ type: z.literal('exit'), id: z.string(), exitCode: z.number().optional() }),
  z.object({ type: z.literal('gone'), id: z.string() }),
])
export type FromDaemon = z.infer<typeof FromDaemon>

/** The one-time code the user copies from the Windows host and pastes into Pitter on the local Mac. */
export type DaemonCode = { address: string; port: number; secret: string }

export const encodeCode = ({ address, port, secret }: DaemonCode): string =>
  `krill-daemon://${address}:${port}/${secret}`

export function decodeCode(text: string): DaemonCode {
  const m = /^krill-daemon:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})\/([\w-]{1,100})$/.exec(text.trim())
  if (!m || Number(m[2]) > 65535) throw new Error('Not a Pitter daemon pairing code')
  return { address: m[1]!, port: Number(m[2]), secret: m[3]! }
}
