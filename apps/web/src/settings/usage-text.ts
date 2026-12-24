import type { EngineUsage, UsageWindow } from '@pitter/protocol'
import type { Translate } from '../i18n/index.js'
import { clampPercent } from './appearance.js'

/** 남은 시간 문구(1h 12m, 3h 0m, 2d 4h). */
export function untilText(t: Translate, ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return t('time.inMin', { n: min })
  const h = Math.floor(min / 60)
  if (h < 24) return t('time.inHour', { h, m: min % 60 })
  return t('time.inDay', { d: Math.floor(h / 24), h: h % 24 })
}

/** 리셋 문구: 하루 안이면 남은 시간, 아니면 orca가 준 요일·시각. */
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

/** 좁은 줄에 낼 엔진. 쓰지 않는 Gemini CLI는 빈 칸만 차지해 뺀다(설정에는 남는다). */
export const barEngines = (engines: EngineUsage[]): EngineUsage[] =>
  engines.filter((e) => e.engine !== 'gemini' || e.status !== 'unavailable')

/** 상태 표시줄 칩 툴팁: `Claude Code · 5-hour limit 62% · Weekly limit 41%`. */
export function chipTitle(t: Translate, e: EngineUsage): string {
  const name = t(`engine.${e.engine}`)
  if (e.status !== 'ok' || e.windows.length === 0) return t('usage.chipEmpty', { engine: name })
  return t('usage.chip', {
    engine: name,
    windows: e.windows.map((w) => `${t(`usage.window.${w.kind}`)} ${clampPercent(w.usedPercent)}%`).join(' · '),
  })
}

/** 요금제 이름을 사람이 읽게: max_5x → Max 5x. */
export function planText(plan: string): string {
  return plan
    .split(/[_-]/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ')
}
