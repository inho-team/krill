import type { PermissionMode } from '@pitter/protocol'

// Permissions that can be chosen per tool. Ported from orca shared/agent-launch/permissions/agent-chat-permission-support.ts.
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

/** Whether this orca lets you choose the permission per chat. */
const PER_CHAT = 'agent-session.permission-modes.v1'

/** Permissions that can be chosen in this tool's chat. Empty for tools that never ask (such as pi and aug), older orca versions and unknown tools. */
export function agentPermissionModes(agent: string, capabilities: readonly string[]): PermissionMode[] {
  return capabilities.includes(PER_CHAT) ? (MODES[agent] ?? []) : []
}
