import type { PermissionMode } from '@pitter/protocol'

// 도구마다 고를 수 있는 권한. orca shared/agent-launch/permissions/agent-chat-permission-support.ts를 옮겼다.
const ALL: PermissionMode[] = ['ask', 'accept-edits', 'auto', 'full-access']
const REVIEWED: PermissionMode[] = ['ask', 'auto', 'full-access']
const PLAIN: PermissionMode[] = ['ask', 'full-access']
const MODES: Record<string, PermissionMode[]> = {
  claude: ALL,
  antigravity: ALL,
  'qwen-code': ALL,
  devin: ALL,
  codebuddy: ALL,
  codex: REVIEWED,
  copilot: REVIEWED,
  kimi: REVIEWED,
  goose: REVIEWED,
  droid: REVIEWED,
  hermes: ['ask', 'accept-edits', 'full-access'],
  grok: PLAIN,
  opencode: PLAIN,
  opencode2: PLAIN,
  omp: PLAIN,
  cursor: PLAIN,
  kiro: PLAIN,
  kilo: PLAIN,
  'mimo-code': PLAIN,
  gemini: PLAIN,
  cline: PLAIN,
  dsh: PLAIN,
  'qoder-cn': PLAIN,
}

/** 채팅마다 권한을 고를 수 있는 orca인지. */
const PER_CHAT = 'agent-session.permission-modes.v1'

/** 이 도구의 채팅에서 고를 수 있는 권한. pi와 aug처럼 묻지 않는 도구, 옛 orca, 모르는 도구는 빈 목록이다. */
export function agentPermissionModes(agent: string, capabilities: readonly string[]): PermissionMode[] {
  return capabilities.includes(PER_CHAT) ? (MODES[agent] ?? []) : []
}
