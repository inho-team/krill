import { ArrowUp, CornerDownRight, ListEnd, Loader2, Square } from 'lucide-react'
import { useI18n } from '../i18n/index.js'
import type { ComposerProps } from './Composer.js'
import type { SendControls } from './use-send-shortcut.js'
import { sendKeys } from './send-shortcut.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'

function useSendTitle(p: ComposerProps) {
  const { t } = useI18n()
  const { settings } = usePitterSettings()
  const shortcut = settings.chatSendShortcut
  const keys = sendKeys()
  const alternate = shortcut === 'mod-enter' ? keys.alternate : keys['mod-enter']
  return [
    shortcut === 'enter' ? t('agent.send') : t('agent.send') + ' (' + keys[shortcut] + ')',
    p.working &&
      !p.terminalDraft &&
      t(settings.chatQueueFollowUps ? 'settings.sendNowHint' : 'settings.queueHint', { key: alternate }),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function ComposerPrimary({
  p,
  sending,
  ready,
  hasDraft,
  controls,
  size,
}: {
  p: ComposerProps
  sending: boolean
  ready: boolean
  hasDraft: boolean
  controls: SendControls
  size: number
}) {
  const { t } = useI18n()
  const sendTitle = useSendTitle(p)
  const { preview } = controls
  const label = preview
    ? t(preview === 'queue' ? 'queue.enqueue' : preview === 'head' ? 'queue.sendHead' : 'queue.send')
    : undefined
  const stops = p.working && !hasDraft && !preview
  return (
    <button
      data-composer-action={stops ? 'stop' : 'send'}
      aria-label={label ?? (stops ? t('agent.stop', { agent: p.agentName }) : t('agent.send'))}
      aria-busy={sending || undefined}
      title={label ?? (stops ? t('agent.stopTitle') : sendTitle)}
      disabled={stops ? !!p.terminalDraft && p.busy : !ready && preview !== 'head'}
      onMouseDown={(e) => {
        e.preventDefault()
        const button = e.currentTarget
        const active = button.ownerDocument.activeElement?.closest('[data-composer]')
        if (e.button === 0 && active && !active.contains(button))
          button.closest('[data-composer]')?.querySelector('textarea')?.focus({ preventScroll: true })
      }}
      onClick={(e) => {
        // Right after sending, the same spot turns into Stop. The second press of a double click is ignored.
        if (e.detail > 1) return
        if (stops) p.onStop()
        else controls.click()
      }}
      style={{ width: size, height: size, marginLeft: p.compact ? 4 : 10 }}
    >
      {preview === 'queue' ? (
        <ListEnd size={16} />
      ) : preview ? (
        <CornerDownRight size={16} />
      ) : stops ? (
        <Square size={14} fill="currentColor" />
      ) : sending ? (
        <Loader2 size={16} />
      ) : (
        <ArrowUp size={16} />
      )}
    </button>
  )
}
