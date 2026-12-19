// 실행 시에는 클론 소스가 아니라 scripts/bundle.mjs가 만든 묶음(out/orca.mjs)을 쓴다.
// 클론에는 node_modules가 없어 클론 소스를 타입 검사에 넣을 수 없다. 그래서 krill이 쓰는 표면만
// 여기서 직접 선언한다. 선언과 실제가 어긋나면 bundle 시험(함수 존재)과 적합성 시험(동작)이 잡는다.
// @ts-ignore 묶음은 빌드 산출물이라 타입 선언이 없다.
import * as bundle from '../out/orca.mjs'

/** orca 페어링 연결 정보. 내용은 orca가 정하고 krill은 JSON으로 저장만 한다. */
export type PairedRuntimeConnection = { readonly [key: string]: unknown }

export type RuntimeRpcError = { code: string; message: string; data?: unknown }

export type RuntimeRpcResponse<T> =
  | { id: string; ok: true; result: T; _meta?: unknown }
  | { id: string; ok: false; error: RuntimeRpcError; _meta?: unknown }

export type RemoteRuntimeClientError = { name: string; code: string; message: string }

export type RemoteRuntimeTransportCallbacks = {
  onResponse(response: RuntimeRpcResponse<unknown>): void
  onBinary?(bytes: Uint8Array): void
  onError(error: RemoteRuntimeClientError): void
  onClose?(code?: number, reason?: string): void
}

export type RemoteRuntimeTransportSubscription = { close(): void }

export type PairingOffer = { readonly [key: string]: unknown }

export type OrcaBundle = {
  sendRemoteRuntimeRequestOnSocket<T>(
    connection: PairedRuntimeConnection,
    method: string,
    params: unknown,
    timeoutMs: number,
    envelope?: unknown,
    validateStatus?: unknown,
    signal?: unknown,
    clientCapabilities?: unknown,
  ): Promise<RuntimeRpcResponse<T>>
  subscribeRemoteRuntimeTransport(
    connection: PairedRuntimeConnection,
    method: string,
    params: unknown,
    timeoutMs: number,
    callbacks: RemoteRuntimeTransportCallbacks,
    options?: { clientCapabilities?: readonly string[] },
  ): Promise<RemoteRuntimeTransportSubscription>
  parsePairingCode(code: string): PairingOffer | null
  exchangeRemotePairingTicket(args: {
    pairingCode: string
    offer: PairingOffer
    hostCapabilities?: readonly string[]
  }): Promise<string>
  pairedRuntimeConnectionFromOffer(offer: PairingOffer): PairedRuntimeConnection
  configureRemoteRuntimeE2EEV2HostLatch(dir: string): void
  structuredAgentSessionCreateParams(args: {
    sessionId: string
    worktree: string
    agent: string
    firstMessage?: unknown
    optionsMode?: 'replace-model-selection'
    options?: Readonly<Record<string, string>>
    randomUuid: () => string
  }): Record<string, unknown>
  structuredAgentSessionPayloadFingerprint(input: {
    method: string
    sessionId: string
    fields: Record<string, unknown>
  }): string
  createStructuredAgentSessionOperationId(randomUuid: () => string, now?: number): string
  structuredAgentSessionMessageSendMutation(message: {
    sessionId: string
    clientOperationId: string
    expectedRuntimeFence: number | null
    body: unknown
  }): Record<string, unknown>
  recognizeAgentProcess(processName: string | null | undefined): { agent: string } | null
}

export const orca = bundle as OrcaBundle
