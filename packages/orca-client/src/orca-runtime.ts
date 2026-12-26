// At run time this uses the bundle made by scripts/bundle.mjs (out/orca.mjs), not the clone source.
// The clone has no node_modules, so its source cannot be type-checked. Only the surface Pitter uses is
// declared here by hand. If the declarations drift from reality, the bundle test (functions exist) and conformance tests (behavior) catch it.
// @ts-ignore The bundle is a build output without type declarations.
import * as bundle from '../out/orca.mjs'

/** orca pairing connection info. orca defines the content; Pitter only stores it as JSON. */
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

export type RemoteRuntimeTransportSubscription = { close(): void; sendBinary?(bytes: Uint8Array): boolean }

/** The parts of the orca tunnel client (BrowserNetworkTunnelClient) that Pitter uses. */
export type OrcaTunnelClient = {
  readonly generation: number
  open(target: {
    host: string
    port: number
  }): Promise<import('node:stream').Duplex & { settleRead?(bytes: number): void }>
  handleBinary(bytes: Uint8Array): void
  close(error?: Error): void
}

/** scrcpy control socket. Returns false when it cannot send. */
export type OrcaScrcpyControl = {
  videoSize(): { width: number; height: number } | null
  sendControl(message: Buffer): boolean
  /** If true, attaching a keyboard (UHID) to the device does not change its screen configuration. */
  readonly uhidKeyboard?: boolean
}

/** Chunk buffer used by the scrcpy video parser (orca RelayFrameBuffer). */
export type OrcaFrameBuffer = {
  readonly length: number
  append(chunk: Buffer): void
  discard(count: number): void
  peek(count: number): Buffer
}

export type OrcaScrcpyFrame = { config: boolean; keyFrame: boolean; pts: bigint; data: Buffer }

/** Result of reading one image inside a visual, and the set of images of one visual. orca defines the content. */
export type OrcaVisualImageLabels = {
  not_found: string
  not_an_image: string
  too_large: string
  unavailable: string
}
export type OrcaVisualImages = { reads: ReadonlyMap<string, unknown>; revision: string }

export type PairingOffer = { readonly [key: string]: unknown }

type ModelOption = {
  id: string
  category?: string
  apply: { composedIntoModel?: boolean }
  kind: { type: 'select'; choices: { value: string; label: string }[] } | { type: 'boolean' }
}
type ModelRow = {
  id: string
  label: string
  defaultEffort?: string | null
  supportsFastMode?: boolean
  defaultFastMode?: boolean
}
type ModelEntry = { agent: string; catalog: unknown; terminal: Record<string, never> }
type TextModel = { id: string; label: string; thinkingLevels?: { id: string; label: string }[] }
export type OrcaBundle = {
  journalActivity(item: unknown): import('@pitter/protocol').AgentItem['activity']
  sanitizeRepoIcon(value: unknown): unknown
  normalizeCustomWorktreeVisibilitySources(value: unknown): { id: string; rootPath: string }[] | undefined
  parsePluginGitInstallInput(value: string): { ok: boolean }
  getAutomationScheduleInputError(schedule: string): string | null
  getTaskEligibleRepos<T extends { id: string }>(repos: T[]): T[]
  getInitialTaskRepoSelection(repos: { id: string }[], preselected: undefined, saved: string[] | null): Set<string>
  getTaskProjectPickerGroups<T extends { id: string }>(repos: T[], preferred: Set<string>): { repo: T; sources: T[] }[]
  getRepoExecutionHostId(repo: { connectionId?: string | null; executionHostId?: string | null }): string
  getAgentSessionOptionLaunchCatalog(agent: string): { modelApply: { launchArgs?: unknown }; models: ModelRow[] } | null
  sourceControlActionOptions(
    agent: string,
    model: string,
  ): { option: ModelOption; route: 'chats' | 'terminals' | null }[]
  agentPickerEntryOptions(entry: ModelEntry, model: string | undefined, surface: 'terminal'): ModelOption[]
  agentPickerModels(entry: ModelEntry): ModelRow[]
  withComposedParts(
    row: ModelRow | undefined,
    current: { options: Record<string, string> },
    options: ModelOption[],
    patch: { options: Record<string, string | null> },
  ): { options: Record<string, string | null> }

  AGENT_SESSION_PERMISSION_OWN_RUNTIME_CAPABILITY: string
  PERMISSION_CHOICE_AGENTS: readonly string[]
  resolveNewChatPermissionForSettings(
    agent: string,
    settings: { agentPermissionDefault: string; agentPermissionOverrides: Record<string, string> },
  ): { choice: string; fellBackFrom: string | null } | null
  agentPermissionChoices(agent: string): readonly string[]
  supportsTerminalAgentQuickCommand(agent: string): boolean
  TERMINAL_QUICK_COMMAND_RUNTIME_CAPABILITIES: readonly string[]
  listCommitMessageAgentIds(): string[]
  isNamingOnlyTextAgent(agent: string): boolean
  getCommitMessageAgentCapability(agent: string): { models: TextModel[]; modelSource: 'static' | 'dynamic' } | undefined
  getCommitMessageModel(agent: string, id: string): TextModel | undefined
  getRepoCommitMessageModelDiscoveryHostKey(repo: {
    connectionId?: string | null | undefined
    executionHostId?: string | null | undefined
  }): string
  saveSourceControlAiActionModelChoice(input: {
    target: { type: 'repo'; repoId: string }
    settings: object
    repo: { sourceControlAi: unknown }
    agentId: string
    actionId: string
    hostKeys: string[]
    change: object
  }): {
    unrecognizedArguments: boolean
    update: {
      sourceControlAi: {
        actionOverrides?: Record<string, { agentArgs?: string | null }>
        modelOverridesByOperation?: Record<
          string,
          {
            selectedModelByAgent?: Record<string, string>
            selectedThinkingByModel?: Record<string, string>
            selectedModelByAgentByHost?: Record<string, Record<string, string>>
          }
        >
      } | null
    }
  }
  TUI_AGENT_DISPLAY_NAMES: Record<string, string>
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
    options?: { clientCapabilities?: readonly string[]; perMessageDeflate?: boolean; signal?: AbortSignal },
  ): Promise<RemoteRuntimeTransportSubscription>
  BrowserNetworkTunnelClient: new (options: {
    tunnelGeneration: number
    sendBinary(bytes: Uint8Array): boolean
    flowControl: unknown
    onClosed(error: Error): void
  }) => OrcaTunnelClient
  BROWSER_NETWORK_TUNNEL_LEGACY_FLOW_CONTROL: unknown
  BROWSER_NETWORK_TUNNEL_WINDOW_V2_FLOW_CONTROL: unknown
  BROWSER_NETWORK_TUNNEL_WINDOW_V2_CAPABILITY: string
  NETWORK_PORT_FORWARD_RUNTIME_CAPABILITY: string
  BrowserNetworkTunnelEvent: {
    safeParse(value: unknown): { success: boolean }
  }
  RelayFrameBuffer: new () => OrcaFrameBuffer
  parseScrcpyVideoFrames(buffer: OrcaFrameBuffer): OrcaScrcpyFrame[]
  parseScrcpyVideoMeta(buffer: Buffer): { codecId: string; width: number; height: number } | null
  encodeInjectTouchEvent(p: {
    action: 'down' | 'up' | 'move'
    pointerId?: bigint
    x: number
    y: number
    screenWidth: number
    screenHeight: number
    pressure?: number
  }): Buffer
  encodeInjectKeycode(p: { action: 'down' | 'up'; keycode: number; repeat?: number; metaState?: number }): Buffer
  sendScrcpyInOrder(control: OrcaScrcpyControl, send: () => boolean): Promise<boolean>
  sendScrcpyText(control: OrcaScrcpyControl, text: string, options?: { paste?: boolean }): Promise<boolean>
  ScrcpyDeviceClipboard: new () => {
    noteControlMessage(message: Buffer): void
    read(chunk: Buffer, deliver: (text: string) => false | Promise<boolean>): void
  }
  isUSKeyboardText(text: string): boolean
  usKeyboardUsageForKey(code: string, key: string, shift: boolean): number | null
  sendScrcpyHidKey(
    control: OrcaScrcpyControl,
    key: { usage: number; shift: boolean },
    fallback: () => Promise<boolean>,
  ): Promise<boolean>
  AvccFrameParser: new (onFrame: (f: { config: boolean; keyFrame: boolean; bytes: ArrayBuffer }) => void) => {
    push(chunk: Uint8Array): void
  }
  parseH264SpsPictureSize(config: Uint8Array): { width: number; height: number } | null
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
    delivery?: 'queue-if-active'
  }): Record<string, unknown>
  agentSessionSendBodyFingerprint(sessionId: string, body: unknown): string
  parseNativeChatVisualDirectiveLine(line: string): { file: string; title: string | null } | null
  isPendingNativeChatVisualDirectiveTail(lastLine: string): boolean
  NATIVE_CHAT_VISUAL_MAX_PER_MESSAGE: number
  findNativeChatVisualImageRefs(html: string): { start: number; end: number; src: string }[]
  extractNativeChatVisualStaticLinks(html: string): ReadonlySet<string>
  readNativeChatVisualImages(args: {
    html: string
    call: (params: { src: string; knownRevision?: string; offset?: number; maxBytes?: number }) => Promise<unknown>
    previous: (src: string) => undefined
    wanted: () => boolean
  }): Promise<OrcaVisualImages | 'abandoned'>
  composeNativeChatVisualPage(html: string, images: OrcaVisualImages, labels: OrcaVisualImageLabels): string
  agentImagePasteWrites(agent: string, images: string[], text: boolean): string[]
  stripSentImagePromptMarkers(text: string, count: number): string
  agentImagePastePath(agent: string, path: string): string
  buildNativeChatImagePasteBytes(path: string): string
  typeAgentTuiCommand(args: {
    command: string
    write(key: string): Promise<'accepted' | 'rejected' | 'unknown'>
  }): Promise<'accepted' | 'rejected' | 'unknown'>
  getAgentSlashCommands(
    agent: string,
  ): readonly { name: string; description?: string; opensInTerminal?: true; reply?: string; orcaOwned?: true }[]
  recognizeAgentProcess(processName: string | null | undefined): { agent: string } | null
  getDiskBaselineSignature(content: string): string
  getWrittenContentDiskSignature(content: string): string
  searchMatchLineParts(match: {
    lineContent: string
    column: number
    matchLength: number
    displayColumn?: number | undefined
    displayMatchLength?: number | undefined
  }): { before: string; match: string; after: string }
  parseComputerTreeText(treeText: string): {
    header: string[]
    elements: { index: number; depth: number; lines: string[] }[]
    footer: string[]
  }
}

export const orca = bundle as OrcaBundle
