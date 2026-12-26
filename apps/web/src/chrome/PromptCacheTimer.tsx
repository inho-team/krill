import { useCallback, useSyncExternalStore } from 'react'
import { cacheCountdown, earliestPromptIdle, type TimedAgent } from '../api/prompt-cache.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useI18n } from '../i18n/index.js'

// The timers for worktrees and sessions share one clock. It stops when the screen is hidden or no time is left.
const listeners = new Map<() => void, number>()
let interval: ReturnType<typeof setInterval> | undefined
function schedule() {
  const active = listeners.size > 0 && !document.hidden
  if (!active && interval !== undefined) {
    clearInterval(interval)
    interval = undefined
  }
  if (active && interval === undefined) interval = setInterval(tick, 1000)
  if (!listeners.size) document.removeEventListener('visibilitychange', tick)
}
function tick() {
  const now = Date.now()
  for (const [notify, end] of listeners) {
    if (end <= now) listeners.delete(notify)
    notify()
  }
  schedule()
}
function listen(notify: () => void, end: number) {
  if (end > Date.now()) {
    listeners.set(notify, end)
    document.addEventListener('visibilitychange', tick)
    schedule()
  }
  return () => {
    listeners.delete(notify)
    schedule()
  }
}

function Countdown({ end }: { end: number }) {
  const { t } = useI18n()
  const subscribe = useCallback((notify: () => void) => listen(notify, end), [end])
  const seconds = useSyncExternalStore(subscribe, () => Math.max(0, Math.ceil((end - Date.now()) / 1000)))
  const { state, label } = cacheCountdown(seconds * 1000)
  const title = state === 'expired' ? t('settings.cacheExpired') : t('settings.cacheRemaining', { time: label })
  return (
    <span className="mono prompt-cache-timer" data-cache-state={state} title={title} role="timer" aria-label={title}>
      <svg
        width="12"
        height="12"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        aria-hidden="true"
      >
        <circle cx="8" cy="9" r="5.5" />
        <path d="M6 1h4M8 1v2m0 6 2.5-2.5M12 5l1.5-1.5" />
      </svg>
      {state !== 'expired' && label}
    </span>
  )
}
export function PromptCacheTimer({ sessions }: { sessions: TimedAgent[] }) {
  const { settings } = usePitterSettings()
  if (!settings.promptCacheTimerEnabled) return null
  const start = earliestPromptIdle(sessions)
  return start === undefined ? null : <Countdown end={start + settings.promptCacheTtlMs} />
}
