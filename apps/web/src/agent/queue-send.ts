import type { AgentQueue, QueuedMessage } from '@pitter/protocol'

const waiting = (m: QueuedMessage) => m.state === 'waiting' && !m.held

/** The first message can be sent even while everything is paused. Individually held messages are not skipped. */
export function canSendHead(queue: AgentQueue, agent: string, working: boolean) {
  const head = queue.messages[0]
  return (
    !!head &&
    waiting(head) &&
    !head.command &&
    !(working && head.automationRun) &&
    (head.targetAgent === undefined || head.targetAgent === agent)
  )
}

/** Sending directly from a row releases its individual hold. Only the next message in line may interrupt work by replacing the agent. */
export function rowSend(queue: AgentQueue, m: QueuedMessage, agent: string, working: boolean) {
  if (!working) return 'send'
  if (m.command || m.automationRun) return 'wait'
  if (m.targetAgent === undefined || m.targetAgent === agent) return 'send'
  return (agent === 'claude' || agent === 'codex') && queue.messages.find(waiting) === m ? 'interrupt' : 'wait'
}
