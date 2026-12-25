import type { AgentItem } from '@pitter/protocol'
import { ChevronDown, ChevronUp, Loader2, ShieldQuestion } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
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
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [clipped, setClipped] = useState(false)
  const detail = useRef<HTMLPreElement>(null)
  const detailId = useId()
  const clamp = approval.state === 'pending' && !open && typeof ResizeObserver !== 'undefined'
  const { description, reason, requiredPath } = approval
  useLayoutEffect(() => {
    const el = detail.current
    if (!el || !clamp) return
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [approval.detail, collapsed, clamp])
  const choose = async (id: string) => {
    if (disabled || submitted !== null) return
    setSubmitted(id)
    if ((await onApprove(item.id, item.revision, id)) === false) setSubmitted(null)
  }
  const pending = approval.state === 'pending'
  const selected = approval.options.find((o) => o.id === approval.selected)?.label ?? approval.selected
  const details = () =>
    !collapsed && (
      <>
        {description && (
          <p className="approval-context" dir="auto">
            {description}
          </p>
        )}
        {reason && (
          <p className="approval-context">
            <strong>{t('agent.approvalReason')}:</strong> {reason}
          </p>
        )}
        {requiredPath && (
          <p className="approval-context">
            <strong>{t('agent.approvalPath')}:</strong> <code>{requiredPath}</code>
          </p>
        )}
        {approval.detail && (
          <pre ref={detail} id={detailId} dir="auto" data-clamp={clamp || undefined}>
            {approval.detail}
          </pre>
        )}
      </>
    )
  const header = () => (
    <div className="approval-header">
      <ShieldQuestion size={14} aria-hidden />
      <p>{approval.title}</p>
      {(approval.detail || description || reason || requiredPath || pending) && (
        <button
          type="button"
          aria-label={t(collapsed ? 'agent.expandApproval' : 'agent.collapseApproval')}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      )}
    </div>
  )
  return (
    <div
      className="approval-card"
      role="group"
      aria-label={approval.title}
      data-item="approval"
      data-mobile={mobile || undefined}
    >
      {header()}
      {details()}
      {pending ? (
        !collapsed &&
        (approval.options.length > 0 || clipped) && (
          <div className="approval-actions">
            {approval.options.map((o, i) => (
              <button
                type="button"
                key={o.id}
                disabled={disabled || submitted !== null}
                aria-busy={submitted === o.id || undefined}
                aria-describedby={approval.detail ? detailId : undefined}
                data-primary={(i === 0 && /^(allow|allow_once|accept|approve|yes)$/i.test(o.intent)) || undefined}
                onClick={() => void choose(o.id)}
              >
                {submitted === o.id && <Loader2 size={14} aria-hidden />} {o.label}
              </button>
            ))}
            {approval.detail && (clipped || open) && (
              <button
                type="button"
                className="approval-details"
                aria-controls={detailId}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {t('agent.approvalDetails')}
                {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
          </div>
        )
      ) : (
        <div className="approval-answer">{t('agent.answered', { option: selected ?? '' })}</div>
      )}
    </div>
  )
}
