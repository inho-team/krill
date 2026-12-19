// orca(MIT) 고정 커밋 클론에서 가져오는 클라이언트 코드의 단일 입구. NOTICE.md 참고.
export { sendRemoteRuntimeRequestOnSocket } from '../../../docs/references/orca/src/shared/remote-runtime/requests/remote-runtime-request-socket'
export { subscribeRemoteRuntimeTransport } from '../../../docs/references/orca/src/shared/remote-runtime/requests/remote-runtime-subscription-transport'
export { parsePairingCode } from '../../../docs/references/orca/src/shared/remote-runtime/pairing/pairing'
export { exchangeRemotePairingTicket } from '../../../docs/references/orca/src/shared/remote-runtime/pairing/remote-pairing-ticket-exchange'
export { pairedRuntimeConnectionFromOffer } from '../../../docs/references/orca/src/shared/remote-runtime/pairing/paired-runtime-connection'
export type { PairedRuntimeConnection } from '../../../docs/references/orca/src/shared/remote-runtime/pairing/paired-runtime-connection'
export type { RuntimeRpcResponse } from '../../../docs/references/orca/src/shared/remote-runtime/rpc/runtime-rpc-envelope'
export type { RemoteRuntimeTransportSubscription } from '../../../docs/references/orca/src/shared/remote-runtime/requests/remote-runtime-subscription-contract'
export { configureRemoteRuntimeE2EEV2HostLatch } from '../../../docs/references/orca/src/shared/remote-runtime/e2ee/node/remote-runtime-e2ee-v2-host-latch'
export {
  decodeTerminalStreamFrame,
  decodeTerminalStreamText,
  TerminalStreamOpcode,
} from '../../../docs/references/orca/src/shared/terminal/stream/terminal-stream-protocol'
export { structuredAgentSessionCreateParams } from '../../../docs/references/orca/src/shared/agent-session/lifecycle/operations/structured-agent-session-create'
export {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint,
} from '../../../docs/references/orca/src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
export { structuredAgentSessionMessageSendMutation } from '../../../docs/references/orca/src/shared/agent-session/requests/structured-agent-session-send-mutation'
export { recognizeAgentProcess } from '../../../docs/references/orca/src/shared/agent-status/process/agent-process-recognition'
