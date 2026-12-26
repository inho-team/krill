import type { BrowserAsk, BrowserSpaceView } from '@pitter/protocol'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'

/** Permissions we have names for. Unknown ones show the name as received. */
const WHAT: Record<string, MessageKey> = {
  camera: 'space.what.camera',
  microphone: 'space.what.microphone',
  geolocation: 'space.what.geolocation',
  'clipboard-read': 'space.what.clipboard',
}

/** A card for answering an agent's request. There is no "always allow" (design section 7.1). */
export function AskCard({
  space,
  ask,
  busy,
  mobile = false,
  onTake,
  onAnswer,
}: {
  space: BrowserSpaceView
  ask: BrowserAsk
  busy: boolean
  mobile?: boolean
  onTake(): void
  onAnswer(allow: boolean): void
}) {
  const { t } = useI18n()
  const name = space.who ?? t('space.agent')
  const title =
    ask.kind === 'handoff'
      ? t('space.ask.handoff', { name })
      : ask.kind === 'login'
        ? t('space.ask.login', { site: ask.site })
        : t('space.ask.permission', {
            site: ask.site,
            what: ask.what.map((w) => (WHAT[w] ? t(WHAT[w]) : w)).join(', '),
          })
  const meta = [space.name, space.who, space.ticket].filter(Boolean).join(' · ')
  return (
    <div
      role="group"
      aria-label={title}
      style={{
        flex: 'none',
        marginTop: mobile ? 0 : 10,
        padding: '12px 14px',
        border: '1px solid var(--line2)',
        borderRadius: 10,
        background: 'var(--surface)',
        display: 'flex',
        alignItems: 'center',
        flexWrap: mobile ? 'wrap' : 'nowrap',
        gap: mobile ? 10 : 14,
      }}
    >
      <div style={{ flex: mobile ? '1 0 100%' : 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{title}</span>
        <span style={{ fontSize: 12, color: 'var(--text4)' }}>{meta}</span>
        {ask.kind === 'handoff' ? (
          <span style={{ fontSize: 13, color: 'var(--text2)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {ask.reason}
          </span>
        ) : (
          <span style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--text3)' }}>
            {ask.kind === 'login' ? t('space.ask.loginMeaning', { site: ask.site }) : t('space.ask.permissionMeaning')}
          </span>
        )}
      </div>
      <button
        disabled={busy}
        onClick={() => onAnswer(false)}
        style={{
          flex: mobile ? 1 : 'none',
          height: mobile ? 44 : 32,
          padding: '0 14px',
          borderRadius: 8,
          border: '1px solid var(--line2)',
          color: 'var(--text)',
          opacity: busy ? 0.45 : 1,
        }}
      >
        {t('space.ask.deny')}
      </button>
      <button
        disabled={busy}
        onClick={() => (ask.kind === 'handoff' ? onTake() : onAnswer(true))}
        style={{
          flex: mobile ? 1 : 'none',
          height: mobile ? 44 : 32,
          padding: '0 14px',
          borderRadius: 8,
          background: 'var(--accent-fill)',
          color: 'var(--accent-on)',
          fontWeight: 600,
          opacity: busy ? 0.45 : 1,
        }}
      >
        {t(ask.kind === 'handoff' ? 'space.ask.take' : 'space.ask.allow')}
      </button>
    </div>
  )
}
