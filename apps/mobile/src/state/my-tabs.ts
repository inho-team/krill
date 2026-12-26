import type { BrowserAct, BrowserMine, BrowserPage, PageAsk } from '@pitter/protocol'
import { RequestFailed } from '../connection/api'
import type { Translate } from '../i18n/text'
import { hostOf } from './browser'

/** An empty new tab. There is nothing to see, so start with the address. */
export const isBlank = (p: Pick<BrowserPage, 'url'>) => p.url === '' || p.url === 'about:blank'

/** What to show in the tab row. For a worktree file, it is the path. */
export const placeOf = (p: BrowserPage) => p.doc?.path ?? (isBlank(p) ? '' : hostOf(p.url))

/** The tabs this phone uses come first; the rest keep the computer's order. */
export function tabRows(m: BrowserMine): { page: BrowserPage; here: boolean; elsewhere: boolean }[] {
  const rows = m.pages.map((page) => {
    const here = m.here.includes(page.id)
    return { page, here, elsewhere: !here && page.remote === true }
  })
  return [...rows.filter((r) => r.here), ...rows.filter((r) => !r.here)]
}

/** The server's descriptions are for developers, so known codes become plain wording. */
export function tabProblem(t: Translate, e: unknown): string {
  const code = e instanceof RequestFailed ? e.code : undefined
  if (code === 'page_closed') return t('mine.fail.gone')
  if (code === 'bad_url' || code === 'blocked_url') return t('browser.fail.url')
  if (code === 'limit_reached') return t('mine.fail.limit')
  if (code === 'browser_unavailable') return t('browser.unavailable')
  return t('browser.fail.other')
}

/** The reply to what the page asked. text is what was typed; login is a site sign-in. */
export function askAnswer(
  ask: PageAsk,
  ok: boolean,
  given: { text?: string; user?: string; password?: string } = {},
): BrowserAct {
  return {
    do: 'answer',
    id: ask.id,
    ok,
    ...(ok && ask.kind === 'prompt' ? { text: given.text ?? '' } : {}),
    ...(ok && ask.kind === 'auth' ? { user: given.user ?? '', password: given.password ?? '' } : {}),
  }
}

/** The name of who asked. Absent if it is not a web address. */
export const askedBy = (from: string) => (/^https?:/.test(from) ? hostOf(from) : undefined)

/** This tab and the new windows opened from it that this phone uses. One screen shows them together. */
export function familyOf(m: BrowserMine, id: string): BrowserPage[] {
  const kin = new Set([id])
  // A new window always comes after the tab that opened it.
  for (const p of m.pages) if (p.openerId && kin.has(p.openerId)) kin.add(p.id)
  return m.pages.filter((p) => kin.has(p.id) && m.here.includes(p.id))
}
