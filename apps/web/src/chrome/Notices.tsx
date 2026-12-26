import type { Notice, NoticeTone } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { AlertIcon, BellIcon, CloseIcon } from '../theme/icons.js'
import './notices.css'

// Connection errors orca gives only in English. Shown as is, they do not make clear what to do.
const LINK_ERRORS = [
  [
    /could not connect to the remote orca runtime|timed out connecting to the remote orca runtime/i,
    'error.link.connect',
  ],
  [/remote orca runtime rejected the pairing token/i, 'error.link.pairing'],
  [/timed out waiting for the remote orca runtime|remote orca runtime stopped/i, 'error.link.timeout'],
  [/remote orca runtime closed the connection|remote runtime connection closed/i, 'error.link.closed'],
] as const

/** The text for a notice. Known connection errors are put in the UI language; the rest stay as received. */
export function noticeText(message: string, t: Translate): string {
  const known = LINK_ERRORS.find(([pattern]) => pattern.test(message))
  return known ? t(known[1]) : message
}

const LABEL = {
  success: 'settings.devSuccess',
  info: 'notice.info',
  warn: 'notice.warn',
  error: 'notice.error',
} as const

/** Notices. If an orca response is the cause, shows the method name (design 6.3). bottom is the height that avoids the bottom tabs on phones. */
export function Notices({
  notices,
  onDismiss,
  actions,
  bottom = 42,
}: {
  actions?: React.ReactNode
  notices: (Omit<Notice, 'tone'> & { tone?: NoticeTone | 'success' })[]
  onDismiss(id: string): void
  bottom?: number
}) {
  const { t } = useI18n()
  if (notices.length === 0) return null
  return (
    <div data-rect="notices" className="notices" style={{ bottom }}>
      {notices.slice(-3).map((n) => {
        const tone = n.tone ?? 'error'
        const text = n.daemonFailure ? t(`daemon.fail.${n.daemonFailure}`) : noticeText(n.message, t)
        const Icon = tone === 'info' || tone === 'success' ? BellIcon : AlertIcon
        return (
          <div key={n.id} role={tone === 'error' ? 'alert' : 'status'} className="notice" data-tone={tone}>
            <span className="notice-icon" role="img" aria-label={t(LABEL[tone])}>
              <Icon size={16} />
            </span>
            <div className="notice-body">
              {n.orcaMethod && <strong>{t('error.orca', { method: n.orcaMethod })}</strong>}
              <span title={text === n.message ? undefined : n.message}>{text}</span>
              {actions}
            </div>
            <button aria-label={t('error.dismiss')} onClick={() => onDismiss(n.id)}>
              <CloseIcon size={12} stroke={2.4} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
