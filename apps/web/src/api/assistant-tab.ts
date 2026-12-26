import type { AgentSummary, AssistantBinding, AssistantBot } from '@pitter/protocol'
import type { AgentTab, Tab } from './store.js'

type Now = {
  assistant?: AssistantBinding | undefined
  assistantBot: AssistantBot
  agents: Record<string, AgentSummary[]>
}

/** The value shown in the assistant tab. With a conversation it is that session's agent; otherwise the settings for the next conversation. */
export function assistantLook({ assistant, assistantBot: bot, agents }: Now) {
  const session = assistant && agents[assistant.hostId]?.find((s) => s.sessionId === assistant.sessionId)
  return {
    assistant: true,
    title: bot.name,
    agent: session?.agent ?? bot.engine,
    ...(assistant ?? { model: bot.model, effort: bot.effort }),
  } satisfies Partial<AgentTab>
}

/** Matches the assistant tab to the conversation and settings from the server. Starting a new conversation detaches the previous session. */
export function syncAssistantTabs(tabs: Tab[], now: Now): Tab[] {
  const main = now.assistant
  return tabs.map((t): Tab => {
    if (t.kind !== 'agent') return t
    if (!t.assistant && !(main && t.hostId === main.hostId && t.sessionId === main.sessionId)) return t
    if (main) return { ...t, ...assistantLook(now), pendingText: undefined }
    return { ...t, ...assistantLook(now), sessionId: undefined, worktreeId: undefined }
  })
}
