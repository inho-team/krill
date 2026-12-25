export { parsePluginGitInstallInput } from '../../../docs/references/orca/src/shared/plugins/installation/plugin-git-install-input'
export { getAutomationScheduleInputError } from '../../../docs/references/orca/src/shared/automations/scheduling/automation-schedule-parsing'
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
export {
  agentSessionSendBodyFingerprint,
  structuredAgentSessionMessageSendMutation,
} from '../../../docs/references/orca/src/shared/agent-session/requests/structured-agent-session-send-mutation'
export { typeAgentTuiCommand } from '../../../docs/references/orca/src/shared/agent-launch/startup/agent-tui-command-typing'
export { getAgentSlashCommands } from '../../../docs/references/orca/src/shared/native-chat/input/commands/native-chat-slash-commands'
export { recognizeAgentProcess } from '../../../docs/references/orca/src/shared/agent-status/process/agent-process-recognition'
// 터널(network.portForward) 클라이언트 표면. 모듈 상태를 가르지 않으려고 같은 묶음에 둔다.
export { BrowserNetworkTunnelClient } from '../../../docs/references/orca/src/main/browser/network/tunnels/browser-network-tunnel-client'
export {
  BROWSER_NETWORK_TUNNEL_LEGACY_FLOW_CONTROL,
  BROWSER_NETWORK_TUNNEL_WINDOW_V2_FLOW_CONTROL,
} from '../../../docs/references/orca/src/main/browser/network/tunnels/browser-network-tunnel-stream-state'
export { pipeUpstreamToClient } from '../../../docs/references/orca/src/main/browser/network/tunnels/remote-browser-socks-upstream'
export { BROWSER_NETWORK_TUNNEL_WINDOW_V2_CAPABILITY } from '../../../docs/references/orca/src/shared/browser/runtime/browser-runtime-capabilities'
export { NETWORK_PORT_FORWARD_RUNTIME_CAPABILITY } from '../../../docs/references/orca/src/shared/remote-runtime/protocol/workspace-ports-runtime-capabilities'
export { BrowserNetworkTunnelEvent } from '../../../docs/references/orca/src/shared/browser/client-hosting/browser-client-host-protocol'
// Android 화면(scrcpy v2.4) 영상 파서·제어 메시지 인코더·SPS 크기 읽기
export { RelayFrameBuffer } from '../../../docs/references/orca/src/shared/remote-runtime/relay/relay-frame-buffer'
export {
  parseScrcpyVideoFrames,
  parseScrcpyVideoMeta,
} from '../../../docs/references/orca/src/main/emulator/android/scrcpy-video-frame-parser'
export {
  encodeInjectKeycode,
  encodeInjectTouchEvent,
} from '../../../docs/references/orca/src/main/emulator/android/scrcpy-control-protocol'
// 글·키·터치를 한 줄로 세워 보내기(영문이 아닌 글은 기기 클립보드로 붙여 넣는다), 기기에서 복사한 글 읽기
export {
  sendScrcpyHidKey,
  sendScrcpyInOrder,
  sendScrcpyText,
} from '../../../docs/references/orca/src/main/emulator/android/scrcpy-input-queue'
export { ScrcpyDeviceClipboard } from '../../../docs/references/orca/src/main/emulator/android/scrcpy-device-clipboard'
// 영문 자판으로 같은 글자가 나오는 키는 기기에 붙인 자판(UHID)으로 누른다.
export {
  isUSKeyboardText,
  usKeyboardUsageForKey,
} from '../../../docs/references/orca/src/shared/emulator/emulator-keyboard-frame'
// iOS 화면의 H.264(serve-sim /stream.avcc)
export { AvccFrameParser } from '../../../docs/references/orca/src/main/emulator/avcc-frame-parser'
export { parseH264SpsPictureSize } from '../../../docs/references/orca/src/main/emulator/android/h264-sps-picture-size'
// 채팅 그림: 답의 그림 줄 읽기, 그림 안 로컬 이미지 읽기와 채워 넣기
export {
  isPendingNativeChatVisualDirectiveTail,
  NATIVE_CHAT_VISUAL_MAX_PER_MESSAGE,
  parseNativeChatVisualDirectiveLine,
} from '../../../docs/references/orca/src/shared/native-chat/visuals/native-chat-visual-directive'
export {
  composeNativeChatVisualPage,
  readNativeChatVisualImages,
} from '../../../docs/references/orca/src/shared/native-chat/visuals/native-chat-visual-image-loading'
export {
  extractNativeChatVisualStaticLinks,
  findNativeChatVisualImageRefs,
} from '../../../docs/references/orca/src/shared/native-chat/visuals/native-chat-visual-images'
// 컴퓨터 제어: 창 요소 글을 줄마다 나누기
export { parseComputerTreeText } from '../../../docs/references/orca/src/shared/computer/computer-use-tree-text'
// 파일 저장: 읽은 뒤 바뀌지 않았는지 가르는 서명
export {
  getDiskBaselineSignature,
  getWrittenContentDiskSignature,
} from '../../../docs/references/orca/src/shared/file-write/disk-baseline-signature'
// 내용 찾기: 맞은 줄을 앞·맞은 곳·뒤로 나누기
export { searchMatchLineParts } from '../../../docs/references/orca/src/shared/file-search/search-match-line-parts'
export { TUI_AGENT_DISPLAY_NAMES } from '../../../docs/references/orca/src/shared/agent-launch/catalog/tui-agent-display-names'
export { supportsTerminalAgentQuickCommand } from '../../../docs/references/orca/src/shared/terminal/quick-commands/terminal-quick-commands'
export { TERMINAL_QUICK_COMMAND_RUNTIME_CAPABILITIES } from '../../../docs/references/orca/src/shared/terminal/quick-commands/terminal-quick-command-capabilities'
export { agentPermissionChoices } from '../../../docs/references/orca/src/shared/agent-launch/permissions/tui-agent-permission-choice'
export { getAgentSessionOptionLaunchCatalog } from '../../../docs/references/orca/src/shared/agent-session/options/agent-session-option-catalog'
export { sourceControlActionOptions } from '../../../docs/references/orca/src/shared/source-control/ai/recipes/source-control-action-options'
export {
  agentPickerEntryOptions,
  agentPickerModels,
  withComposedParts,
} from '../../../docs/references/orca/src/shared/agent-launch/picker/agent-launch-picker-catalog'
export {
  getTaskEligibleRepos,
  getInitialTaskRepoSelection,
  getTaskProjectPickerGroups,
} from '../../../docs/references/orca/src/shared/work-items/task-repo-selection'
export { getRepoExecutionHostId } from '../../../docs/references/orca/src/shared/execution-host/execution-host'
export {
  getCommitMessageAgentCapability,
  getCommitMessageModel,
  listCommitMessageAgentIds,
  isNamingOnlyTextAgent,
} from '../../../docs/references/orca/src/shared/source-control/ai/generation/commit-message-agent-spec'
export { saveSourceControlAiActionModelChoice } from '../../../docs/references/orca/src/shared/source-control/ai/settings/source-control-ai-action-model-choice'
export { getRepoCommitMessageModelDiscoveryHostKey } from '../../../docs/references/orca/src/shared/source-control/ai/generation/commit-message-host-key'
export { normalizeCustomWorktreeVisibilitySources } from '../../../docs/references/orca/src/shared/worktree/visibility/visibility-sources'
export { sanitizeRepoIcon } from '../../../docs/references/orca/src/shared/repository/appearance/repo-icon'

import { itemBlocks } from '../../../docs/references/orca/src/shared/agent-session/view/structured-agent-session-item-blocks'
import { buildEditSummaries } from '../../../docs/references/orca/src/shared/native-chat/tools/native-chat-edit-cards'
import { companionDiffCallId } from '../../../docs/references/orca/src/shared/native-chat/tools/native-chat-companion-diff'
import { nativeChatTurnOpenedPullRequests } from '../../../docs/references/orca/src/shared/native-chat/tools/native-chat-opened-pull-requests'

/** 긴 입력을 한 줄로 줄이기 전에 Orca가 표시하는 변경과 생성 결과만 뽑는다. */
export function journalActivity(item: Parameters<typeof itemBlocks>[0]) {
  const row = itemBlocks(item)
  if (!row) return
  const edits = []
  for (const [call, edit] of buildEditSummaries(row.blocks)) {
    const owner = companionDiffCallId(call)
    for (const file of edit.files) {
      edits.push({
        path: file.path,
        added: file.added,
        removed: file.removed,
        ...(file.oldPath ? { oldPath: file.oldPath } : {}),
        ...(file.changeKind === 'deleted' ? { deleted: true } : {}),
        ...(file.truncated || (item.body.kind === 'diff' && item.body.patch.truncated) ? { partial: true } : {}),
        ...(owner ? { owner } : call.callId ? { callId: call.callId } : {}),
      })
    }
  }
  const message = { ...row, id: item.itemId, timestamp: null, source: 'transcript' as const }
  const opened = nativeChatTurnOpenedPullRequests([message], ['row'])
    .byTurn.get('row')
    ?.map(({ provider, url, number }) => ({ provider, url, number }))
  if (edits.length || opened?.length)
    return { ...(edits.length ? { edits } : {}), ...(opened?.length ? { opened } : {}) }
}

export { resolveNewChatPermissionForSettings } from '../../../docs/references/orca/src/shared/agent-launch/permissions/agent-chat-permission-mode'
export { PERMISSION_CHOICE_AGENTS } from '../../../docs/references/orca/src/shared/agent-launch/permissions/tui-agent-permission-choice'
export { AGENT_SESSION_PERMISSION_OWN_RUNTIME_CAPABILITY } from '../../../docs/references/orca/src/shared/agent-session/options/permissions/agent-session-permission-modes-capability'
export { stripSentImagePromptMarkers } from '../../../docs/references/orca/src/shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
export { agentImagePastePath } from '../../../docs/references/orca/src/shared/native-chat/input/composer/agent-image-paste-path'
export { agentImagePasteWrites } from '../../../docs/references/orca/src/shared/native-chat/input/composer/agent-image-paste'
export { buildNativeChatImagePasteBytes } from '../../../docs/references/orca/src/shared/native-chat/input/composer/native-chat-paste-bytes'
