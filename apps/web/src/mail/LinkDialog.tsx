import { useState } from 'react'
import { useReturnFocus } from '../connections/use-return-focus.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../team/DialogFrame.js'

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
          <button className="ui-btn" autoFocus onClick={onClose}>
            {t('add.cancel')}
          </button>
          <button className="ui-btn" onClick={() => void copy().catch(() => {})}>
            {t(copied ? 'mail.link.copied' : 'mail.link.copy')}
          </button>
          {web && (
            <button
              className="ui-btn primary"
              onClick={() => {
                window.open(url, '_blank', 'noopener,noreferrer')
                onClose()
              }}
            >
              {t('mail.link.open')}
            </button>
          )}
        </>
      }
    >
      <div className="ui-form mail-link">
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
