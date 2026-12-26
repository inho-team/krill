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
    // Keep the E2EE v2 host records in the krill-b0 folder, not in the orca profile.
    orca.configureRemoteRuntimeE2EEV2HostLatch(defaultB0Home())
    latchConfigured = true
  }
}

/** Client capabilities krill-b0 sends. The agent session probe widens them in Task 5. */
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
  if (!offer) throw new Error('Cannot read the pairing code (it must have the form orca://pair?...).')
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
  if (!exchanged) throw new Error('Cannot read the exchanged pairing code.')
  const host: B0Host = {
    name,
    connection: orca.pairedRuntimeConnectionFromOffer(exchanged),
    pairedAt: new Date().toISOString(),
    pairingKind: kind
  }
  saveHost(host)
  return host
}
