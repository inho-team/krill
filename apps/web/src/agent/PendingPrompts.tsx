import type { AgentItem } from '@pitter/protocol'
import type { ComponentProps } from 'react'
import { ApprovalCard } from './ApprovalCard.js'
import { QuestionCard } from './QuestionCard.js'

/** Approval and question cards pinned above the composer. */
export function PendingPrompts({
  scope,
  items,
  onAnswer,
  onApprove,
  ...state
}: {
  /** Keeps the same item ID and input state in another conversation from mixing. */
  scope: (string | undefined)[]
  items: AgentItem[]
  mobile: boolean
  disabled: boolean
  onAnswer: ComponentProps<typeof QuestionCard>['onAnswer']
  onApprove: ComponentProps<typeof ApprovalCard>['onApprove']
}) {
  if (!items.length) return null
  return (
    <div className="approval-dock">
      {items.map((item) => {
        const key = JSON.stringify([...scope, item.id, item.revision])
        return item.kind === 'question' ? (
          <QuestionCard key={key} docked item={item} ask={item.ask!} onAnswer={onAnswer} {...state} />
        ) : (
          <ApprovalCard key={key} item={item} approval={item.approval!} onApprove={onApprove} {...state} />
        )
      })}
    </div>
  )
}
