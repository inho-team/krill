import type { AgentQueue, QueuedMessage } from '@pitter/protocol'

const waiting = (m: QueuedMessage) => m.state === 'waiting' && !m.held

/** 전체 일시 정지 중에도 첫 글을 보낼 수 있다. 개별 보류 글은 건너뛰지 않는다. */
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

/** 행에서 직접 보내면 개별 보류를 해제한다. 에이전트 교체는 다음 차례인 글만 작업을 끊을 수 있다. */
export function rowSend(queue: AgentQueue, m: QueuedMessage, agent: string, working: boolean) {
  if (!working) return 'send'
  if (m.command || m.automationRun) return 'wait'
  if (m.targetAgent === undefined || m.targetAgent === agent) return 'send'
  return (agent === 'claude' || agent === 'codex') && queue.messages.find(waiting) === m ? 'interrupt' : 'wait'
}
