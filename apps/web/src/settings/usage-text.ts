import type { EngineUsage, UsageWindow } from '@pitter/protocol'
import type { Translate } from '../i18n/index.js'
import { clampPercent } from './appearance.js'

/** Remaining time text (1h 12m, 3h 0m, 2d 4h). */
export function untilText(t: Translate, ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return t('time.inMin', { n: min })
  const h = Math.floor(min / 60)
  if (h < 24) return t('time.inHour', { h, m: min % 60 })
  return t('time.inDay', { d: Math.floor(h / 24), h: h % 24 })
}

/** Reset text: the remaining time within a day, otherwise the day and time given by orca. */
export function resetText(t: Translate, w: UsageWindow, now: number): string | undefined {
  if (w.resetsAt && w.resetsAt - now < 86_400_000 && w.resetsAt > now)
    return t('usage.resetsIn', { when: untilText(t, w.resetsAt - now) })
  if (w.resetText) return t('usage.resets', { when: w.resetText })
  if (w.resetsAt && w.resetsAt > now) return t('usage.resetsIn', { when: untilText(t, w.resetsAt - now) })
  return undefined
}

export function agoText(t: Translate, ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return t('time.justNow')
  if (min < 60) return t('time.minAgo', { n: min })
  return t('time.hourAgo', { n: Math.floor(min / 60) })
}

/** The engines to show in a narrow row. An unused Gemini CLI only takes up space, so it is left out (it stays in settings). */
export const barEngines = (engines: EngineUsage[]): EngineUsage[] =>
  engines.filter((e) => e.engine !== 'gemini' || e.status !== 'unavailable')

/** Status bar chip tooltip: `Claude Code · 5-hour limit 62% · Weekly limit 41%`. */
export function chipTitle(t: Translate, e: EngineUsage): string {
  const name = t(`engine.${e.engine}`)
  if (e.status !== 'ok' || e.windows.length === 0) return t('usage.chipEmpty', { engine: name })
  return t('usage.chip', {
    engine: name,
    windows: e.windows.map((w) => `${t(`usage.window.${w.kind}`)} ${clampPercent(w.usedPercent)}%`).join(' · '),
  })
}

/** Makes the plan name readable: max_5x → Max 5x. */
export function planText(plan: string): string {
  return plan
    .split(/[_-]/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ')
}
