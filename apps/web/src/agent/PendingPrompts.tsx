import type { AgentItem } from '@pitter/protocol'
import type { ComponentProps } from 'react'
import { ApprovalCard } from './ApprovalCard.js'
import { QuestionCard } from './QuestionCard.js'

/** 작성창 위에 고정하는 승인·질문 카드. */
export function PendingPrompts({
  scope,
  items,
  onAnswer,
  onApprove,
  ...state
}: {
  /** 다른 대화의 같은 항목 ID와 입력 상태가 섞이지 않게 한다. */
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
