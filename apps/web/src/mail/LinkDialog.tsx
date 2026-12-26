import { useState } from 'react'
import { useReturnFocus } from '../connections/use-return-focus.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { Button, CloseButton } from '../worktree/Frame.js'

/** Shows where a link in a message really goes. Only web pages can be opened from here. */
export function LinkDialog({ url, onClose }: { url: string; onClose(): void }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  useReturnFocus()
  const web = /^https?:/i.test(url)
  const copy = () => navigator.clipboard.writeText(web ? url : url.replace(/^mailto:/i, '')).then(() => setCopied(true))
  return (
    <DialogFrame
      title={t(web ? 'mail.link.title' : 'mail.link.mailTitle')}
      maxWidth={520}
      zIndex={45}
      onClose={onClose}
      footer={
        <>
          <CloseButton phone={false} autoFocus onClose={onClose} />
          <Button phone={false} onClick={() => void copy().catch(() => {})}>
            {t(copied ? 'mail.link.copied' : 'mail.link.copy')}
          </Button>
          {web && (
            <Button
              phone={false}
              kind="primary"
              onClick={() => {
                window.open(url, '_blank', 'noopener,noreferrer')
                onClose()
              }}
            >
              {t('mail.link.open')}
            </Button>
          )}
        </>
      }
    >
      <div className="mail-link">
        {web && (
          <p>
            {t('mail.link.host')} <strong>{new URL(url).host}</strong>
          </p>
        )}
        <code className="mono">{url}</code>
      </div>
    </DialogFrame>
  )
}
