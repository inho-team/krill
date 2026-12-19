import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { orca } from './orca-runtime.js'
import { callOrcaRaw, type OrcaConnection } from './rpc.js'
import { OrcaStatusShape, type OrcaStatus } from './version.js'

/**
 * orca 페어링 코드(orca://pair?...)로 붙고, 일회용 티켓을 기기 연결 정보로 바꾼다.
 * 저장은 하지 않는다(서버가 한다). 코드는 로그에 쓰지 않는다.
 */
export async function pairFromCode(code: string): Promise<{ connection: OrcaConnection; status: OrcaStatus }> {
  const offer = orca.parsePairingCode(code)
  if (!offer) throw new Error('페어링 코드를 읽을 수 없다(orca://pair?... 형식이어야 한다).')
  const first = orca.pairedRuntimeConnectionFromOffer(offer)
  const firstStatus = await callOrcaRaw(first, 'status.get', undefined)
  if (!firstStatus.ok) throw new OrcaRpcError('status.get', firstStatus.error.code, firstStatus.error.message)
  const hostCapabilities = (firstStatus.result as { capabilities?: string[] }).capabilities
  const exchangedCode = await orca.exchangeRemotePairingTicket({ pairingCode: code, offer, hostCapabilities })
  const exchanged = orca.parsePairingCode(exchangedCode)
  if (!exchanged) throw new Error('교환한 페어링 코드를 읽을 수 없다.')
  const connection = orca.pairedRuntimeConnectionFromOffer(exchanged)
  const status = await callOrcaRaw(connection, 'status.get', undefined)
  if (!status.ok) throw new OrcaRpcError('status.get', status.error.code, status.error.message)
  return { connection, status: expectShape('status.get', status.result, OrcaStatusShape) }
}
