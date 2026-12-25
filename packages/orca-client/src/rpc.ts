import type * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { orca, type PairedRuntimeConnection, type RuntimeRpcResponse } from './orca-runtime.js'

export type OrcaConnection = PairedRuntimeConnection

let clientHome: string | undefined
let latchConfiguredFor: string | undefined

/** E2EE v2 호스트 기록을 둘 폴더. orca 프로필이 아니라 Pitter 데이터 폴더를 쓴다. */
export function setOrcaClientHome(dir: string): void {
  clientHome = dir
}

export function ensureClientHome(): void {
  if (!clientHome) throw new Error('setOrcaClientHome을 먼저 불러야 한다.')
  if (latchConfiguredFor !== clientHome) {
    orca.configureRemoteRuntimeE2EEV2HostLatch(clientHome)
    latchConfiguredFor = clientHome
  }
}

export type CallOptions = {
  timeoutMs?: number
  capabilities?: readonly string[]
  /** 같은 ID로 다시 부르면 orca가 처음 결과를 돌려준다(agent.send에 필요). UUID. */
  requestId?: string
  /** 취소하면 연결을 닫아 orca가 하던 일을 멈춘다. */
  signal?: AbortSignal | undefined
}

export async function callOrcaRaw(conn: OrcaConnection, method: string, params: unknown, opts: CallOptions = {}) {
  ensureClientHome()
  return await orca.sendRemoteRuntimeRequestOnSocket<unknown>(
    conn,
    method,
    params,
    opts.timeoutMs ?? 15_000,
    opts.requestId === undefined ? undefined : { orchestrationRequestId: opts.requestId },
    undefined,
    opts.signal,
    (opts.capabilities ?? []) as never,
  )
}

/** 성공 값. 실패 응답은 OrcaRpcError. */
export function resultOf(method: string, response: RuntimeRpcResponse<unknown>): unknown {
  if (!response.ok) throw new OrcaRpcError(method, response.error.code, response.error.message, response.error.data)
  return response.result
}

/** 요청을 보내고 응답 모양을 검사한다. 실패 응답은 OrcaRpcError, 모양이 다르면 UnexpectedOrcaResponse. */
export async function callOrca<T>(
  conn: OrcaConnection,
  method: string,
  params: unknown,
  schema: z.ZodType<T>,
  opts: CallOptions = {},
): Promise<T> {
  return expectShape(method, resultOf(method, await callOrcaRaw(conn, method, params, opts)), schema)
}
