import type * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { orca, type PairedRuntimeConnection, type RuntimeRpcResponse } from './orca-runtime.js'

export type OrcaConnection = PairedRuntimeConnection

let clientHome: string | undefined
let latchConfiguredFor: string | undefined

/** Folder for the E2EE v2 host records. Uses the Pitter data folder, not the orca profile. */
export function setOrcaClientHome(dir: string): void {
  clientHome = dir
}

export function ensureClientHome(): void {
  if (!clientHome) throw new Error('setOrcaClientHome must be called first.')
  if (latchConfiguredFor !== clientHome) {
    orca.configureRemoteRuntimeE2EEV2HostLatch(clientHome)
    latchConfiguredFor = clientHome
  }
}

export type CallOptions = {
  timeoutMs?: number
  capabilities?: readonly string[]
  /** Calling again with the same ID makes orca return the first result (needed for agent.send). UUID. */
  requestId?: string
  /** Cancelling closes the connection, which stops what orca was doing. */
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

/** The success value. A failed response is OrcaRpcError. */
export function resultOf(method: string, response: RuntimeRpcResponse<unknown>): unknown {
  if (!response.ok) throw new OrcaRpcError(method, response.error.code, response.error.message, response.error.data)
  return response.result
}

/** Sends a request and checks the response shape. A failed response is OrcaRpcError; a different shape is UnexpectedOrcaResponse. */
export async function callOrca<T>(
  conn: OrcaConnection,
  method: string,
  params: unknown,
  schema: z.ZodType<T>,
  opts: CallOptions = {},
): Promise<T> {
  return expectShape(method, resultOf(method, await callOrcaRaw(conn, method, params, opts)), schema)
}
