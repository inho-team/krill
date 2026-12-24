import type { ReplyTarget } from './reply.js'
import { CloseIcon } from '../theme/icons.js'
import { useI18n } from '../i18n/index.js'

export function ReplyPreview({
  reply,
  agentName,
  onReveal,
  onCancel,
}: {
  reply: ReplyTarget
  agentName: string
  onReveal(id: string): void
  onCancel(): void
}) {
  const { t } = useI18n()
  return (
    <div className="chat-reply">
      <span>{t('agent.replyTo', { name: reply.author === 'user' ? t('agent.you') : agentName })}</span>
      <button type="button" aria-label={t('agent.reveal')} onClick={() => onReveal(reply.id)}>
        {reply.excerpt.split('\n')[0]}
      </button>
      <button
        type="button"
        aria-label={t('agent.cancelReply')}
        onClick={() => {
          onCancel()
        }}
      >
        <CloseIcon size={14} />
      </button>
    </div>
  )
}
