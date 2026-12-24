import type { AgentItem } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'
import './approval.css'

export function ApprovalCard({
  item,
  approval,
  disabled,
  mobile,
  onApprove,
}: {
  item: AgentItem
  approval: NonNullable<AgentItem['approval']>
  disabled: boolean
  mobile: boolean
  onApprove(itemId: string, revision: number, optionId: string): void | Promise<boolean>
}) {
  const { t } = useI18n()
  const [collapsed, setCollapsed] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const choose = async (id: string) => {
    if (disabled || submitted) return
    setSubmitted(true)
    if ((await onApprove(item.id, item.revision, id)) === false) setSubmitted(false)
  }
  const pending = approval.state === 'pending'
  const selected = approval.options.find((o) => o.id === approval.selected)?.label ?? approval.selected
  return (
    <div className="approval-card" data-item="approval" data-mobile={mobile || undefined}>
      <div className="approval-header">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 2Q9 5 3.5 5v7q0 6 8.5 10 8.5-4 8.5-10V5Q15 5 12 2Z" />
          <path d="M9.8 9a2.3 2.3 0 1 1 3.5 2c-.8.5-1.3.8-1.3 1.7M12 16h.01" />
        </svg>
        <p>{approval.title}</p>
        {(approval.detail || pending) && (
          <button
            type="button"
            aria-label={t(collapsed ? 'agent.expandApproval' : 'agent.collapseApproval')}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            <ChevronDown size={14} />
          </button>
        )}
      </div>
      {!collapsed && approval.detail && <pre dir="auto">{approval.detail}</pre>}
      {pending ? (
        !collapsed &&
        approval.options.length > 0 && (
          <div className="approval-actions">
            {approval.options.map((o, i) => (
              <button
                type="button"
                key={o.id}
                disabled={disabled || submitted}
                data-primary={(i === 0 && /^(allow|accept|approve|yes)$/i.test(o.intent)) || undefined}
                onClick={() => void choose(o.id)}
              >
                {o.label}
              </button>
            ))}
          </div>
        )
      ) : (
        <div className="approval-answer">{t('agent.answered', { option: selected ?? '' })}</div>
      )}
    </div>
  )
}
