import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { orca } from './orca-runtime.js'
import { callOrcaRaw, type OrcaConnection } from './rpc.js'
import { OrcaStatusShape, type OrcaStatus } from './version.js'

/**
 * Attaches with an orca pairing code (orca://pair?...) and exchanges the one-time ticket for device connection info.
 * Does not store anything (the server does). The code is not written to logs.
 */
export async function pairFromCode(code: string): Promise<{ connection: OrcaConnection; status: OrcaStatus }> {
  const offer = orca.parsePairingCode(code)
  if (!offer) throw new Error('Cannot read the pairing code (it must be in the orca://pair?... format).')
  const first = orca.pairedRuntimeConnectionFromOffer(offer)
  const firstStatus = await callOrcaRaw(first, 'status.get', undefined)
  if (!firstStatus.ok) throw new OrcaRpcError('status.get', firstStatus.error.code, firstStatus.error.message)
  const hostCapabilities = (firstStatus.result as { capabilities?: string[] }).capabilities
  const exchangedCode = await orca.exchangeRemotePairingTicket({ pairingCode: code, offer, hostCapabilities })
  const exchanged = orca.parsePairingCode(exchangedCode)
  if (!exchanged) throw new Error('Cannot read the exchanged pairing code.')
  const connection = orca.pairedRuntimeConnectionFromOffer(exchanged)
  const status = await callOrcaRaw(connection, 'status.get', undefined)
  if (!status.ok) throw new OrcaRpcError('status.get', status.error.code, status.error.message)
  return { connection, status: expectShape('status.get', status.result, OrcaStatusShape) }
}
