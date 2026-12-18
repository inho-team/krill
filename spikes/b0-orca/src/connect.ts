import type * as z from 'zod'
import { expectShape } from './expect-shape.js'
import { defaultB0Home, saveHost, type B0Host } from './hosts.js'
import { orca, type PairedRuntimeConnection } from './orca-runtime.js'

export class OrcaRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
    message: string,
    readonly data?: unknown
  ) {
    super(`${method}: ${code}: ${message}`)
    this.name = 'OrcaRpcError'
  }
}

let latchConfigured = false
function ensureLatch(): void {
  if (!latchConfigured) {
    // orca 프로필이 아니라 krill-b0 폴더에 E2EE v2 호스트 기록을 둔다.
    orca.configureRemoteRuntimeE2EEV2HostLatch(defaultB0Home())
    latchConfigured = true
  }
}

/** krill-b0이 보내는 client capability. 에이전트 세션 탐침은 Task 5에서 넓힌다. */
export const B0_CLIENT_CAPABILITIES: readonly string[] = []

export async function callRaw(
  connection: PairedRuntimeConnection,
  method: string,
  params: unknown,
  timeoutMs = 15_000,
  capabilities: readonly string[] = B0_CLIENT_CAPABILITIES
) {
  ensureLatch()
  return await orca.sendRemoteRuntimeRequestOnSocket<unknown>(
    connection,
    method,
    params,
    timeoutMs,
    undefined,
    undefined,
    undefined,
    capabilities as never
  )
}

export async function call<T>(
  host: B0Host,
  method: string,
  params: unknown,
  schema: z.ZodType<T>,
  timeoutMs = 15_000,
  capabilities: readonly string[] = B0_CLIENT_CAPABILITIES
): Promise<T> {
  const response = await callRaw(host.connection, method, params, timeoutMs, capabilities)
  if (!response.ok) {
    throw new OrcaRpcError(method, response.error.code, response.error.message, response.error.data)
  }
  return expectShape(method, response.result, schema)
}

export async function pairFromCode(
  name: string,
  code: string,
  kind: B0Host['pairingKind']
): Promise<B0Host> {
  const offer = orca.parsePairingCode(code)
  if (!offer) throw new Error('페어링 코드를 읽을 수 없다(orca://pair?... 형식이어야 한다).')
  const first = orca.pairedRuntimeConnectionFromOffer(offer)
  const status = await callRaw(first, 'status.get', undefined)
  if (!status.ok) {
    throw new OrcaRpcError('status.get', status.error.code, status.error.message)
  }
  const capabilities = (status.result as { capabilities?: string[] }).capabilities
  const exchangedCode = await orca.exchangeRemotePairingTicket({
    pairingCode: code,
    offer,
    hostCapabilities: capabilities
  })
  const exchanged = orca.parsePairingCode(exchangedCode)
  if (!exchanged) throw new Error('교환한 페어링 코드를 읽을 수 없다.')
  const host: B0Host = {
    name,
    connection: orca.pairedRuntimeConnectionFromOffer(exchanged),
    pairedAt: new Date().toISOString(),
    pairingKind: kind
  }
  saveHost(host)
  return host
}
