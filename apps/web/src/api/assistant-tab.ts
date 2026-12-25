import type { AgentSummary, AssistantBinding, AssistantBot } from '@pitter/protocol'
import type { AgentTab, Tab } from './store.js'

type Now = {
  assistant?: AssistantBinding | undefined
  assistantBot: AssistantBot
  agents: Record<string, AgentSummary[]>
}

/** 비서 탭에 비출 값. 대화가 있으면 그 세션의 에이전트이고, 없으면 다음 대화에 쓸 설정이다. */
export function assistantLook({ assistant, assistantBot: bot, agents }: Now) {
  const session = assistant && agents[assistant.hostId]?.find((s) => s.sessionId === assistant.sessionId)
  return {
    assistant: true,
    title: bot.name,
    agent: session?.agent ?? bot.engine,
    ...(assistant ?? { model: bot.model, effort: bot.effort }),
  } satisfies Partial<AgentTab>
}

/** 비서 탭을 서버가 준 대화와 설정에 맞춘다. 새 대화로 시작하면 앞 세션과의 연결을 뗀다. */
export function syncAssistantTabs(tabs: Tab[], now: Now): Tab[] {
  const main = now.assistant
  return tabs.map((t): Tab => {
    if (t.kind !== 'agent') return t
    if (!t.assistant && !(main && t.hostId === main.hostId && t.sessionId === main.sessionId)) return t
    if (main) return { ...t, ...assistantLook(now), pendingText: undefined }
    return { ...t, ...assistantLook(now), sessionId: undefined, worktreeId: undefined }
  })
}
