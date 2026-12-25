import type { BrowserAct, BrowserMine, BrowserPage, PageAsk } from '@pitter/protocol'
import { RequestFailed } from '../connection/api'
import type { Translate } from '../i18n/text'
import { hostOf } from './browser'

/** 빈 새 탭. 볼 것이 없으므로 주소부터 받는다. */
export const isBlank = (p: Pick<BrowserPage, 'url'>) => p.url === '' || p.url === 'about:blank'

/** 탭 줄에 보일 곳. 워크트리의 파일이면 그 경로다. */
export const placeOf = (p: BrowserPage) => p.doc?.path ?? (isBlank(p) ? '' : hostOf(p.url))

/** 이 폰이 쓰는 탭이 앞에 오고, 나머지는 컴퓨터의 순서 그대로다. */
export function tabRows(m: BrowserMine): { page: BrowserPage; here: boolean; elsewhere: boolean }[] {
  const rows = m.pages.map((page) => {
    const here = m.here.includes(page.id)
    return { page, here, elsewhere: !here && page.remote === true }
  })
  return [...rows.filter((r) => r.here), ...rows.filter((r) => !r.here)]
}

/** 서버의 설명은 개발자용이라 아는 코드를 우리말로 바꾼다. */
export function tabProblem(t: Translate, e: unknown): string {
  const code = e instanceof RequestFailed ? e.code : undefined
  if (code === 'page_closed') return t('mine.fail.gone')
  if (code === 'bad_url' || code === 'blocked_url') return t('browser.fail.url')
  if (code === 'limit_reached') return t('mine.fail.limit')
  if (code === 'browser_unavailable') return t('browser.unavailable')
  return t('browser.fail.other')
}

/** 페이지가 물은 것에 보내는 답. text는 적은 글, login은 사이트 로그인이다. */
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

/** 물은 곳의 이름. 웹 주소가 아니면 없다. */
export const askedBy = (from: string) => (/^https?:/.test(from) ? hostOf(from) : undefined)

/** 이 탭과, 이 탭에서 이어 열린 새 창 가운데 이 폰이 쓰는 것. 화면 하나가 함께 보인다. */
export function familyOf(m: BrowserMine, id: string): BrowserPage[] {
  const kin = new Set([id])
  // 새 창은 늘 연 탭보다 뒤에 있다.
  for (const p of m.pages) if (p.openerId && kin.has(p.openerId)) kin.add(p.id)
  return m.pages.filter((p) => kin.has(p.id) && m.here.includes(p.id))
}
