import type { Notice, NoticeTone } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { AlertIcon, BellIcon, CloseIcon } from '../theme/icons.js'
import './notices.css'

// orca가 영어로만 주는 연결 오류. 그대로 보이면 무엇을 해야 하는지 알기 어렵다.
const LINK_ERRORS = [
  [
    /could not connect to the remote orca runtime|timed out connecting to the remote orca runtime/i,
    'error.link.connect',
  ],
  [/remote orca runtime rejected the pairing token/i, 'error.link.pairing'],
  [/timed out waiting for the remote orca runtime|remote orca runtime stopped/i, 'error.link.timeout'],
  [/remote orca runtime closed the connection|remote runtime connection closed/i, 'error.link.closed'],
] as const

/** 알림에 보일 글. 아는 연결 오류는 화면 언어로 바꾸고, 나머지는 받은 그대로 둔다. */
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

/** 알림. orca 응답이 원인이면 메서드 이름을 보여 준다(설계 6.3). bottom은 폰에서 하단 탭을 피하는 높이. */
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
