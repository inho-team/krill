// 한 저장소의 쿠키와 localStorage를 읽고 다른 저장소에 넣는다. 값은 로그와 오류에 담지 않는다.
import { WebContentsView, type Session } from 'electron'
import { cdpOf, isOpen } from './browser-cdp.js'
import type { Login, SavedCookie } from './login-store.js'

type Entries = [string, string][]
const PAGE_MS = 5000
const AT_ONCE = 6

/** 쿠키의 도메인이나 호스트가 이 사이트의 것인지. 사이트는 등록 도메인이라 하위 주소까지 본다. */
export const belongs = (domain: string, site: string) => {
  const host = domain.replace(/^\./, '')
  return host === site || host.endsWith(`.${site}`)
}

export async function readCookies(ses: Session, site?: string): Promise<SavedCookie[]> {
  return (await ses.cookies.get({}))
    .filter((c) => c.domain && (site === undefined || belongs(c.domain, site)))
    .map(({ name, value, domain, path, hostOnly, secure, httpOnly, sameSite, expirationDate }) => ({
      name,
      value,
      domain: domain!,
      path: path ?? '/',
      ...(hostOnly ? { hostOnly } : {}),
      ...(secure ? { secure } : {}),
      ...(httpOnly ? { httpOnly } : {}),
      sameSite,
      ...(expirationDate === undefined ? {} : { expirationDate }),
    }))
}

const keyOf = (c: SavedCookie) => JSON.stringify([c.domain, c.path, c.name])

/** 넣은 수를 준다. keep이면 이미 있는 쿠키를 덮지 않는다. */
export async function writeCookies(ses: Session, cookies: SavedCookie[], keep = false): Promise<number> {
  const known = new Set(keep ? (await readCookies(ses)).map(keyOf) : [])
  const now = Date.now() / 1000
  const done = await Promise.all(
    cookies
      .filter((c) => !known.has(keyOf(c)) && (c.expirationDate === undefined || c.expirationDate > now))
      .map(({ hostOnly, domain, ...c }) =>
        ses.cookies
          .set({
            ...c,
            url: `${c.secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${c.path}`,
            ...(hostOnly ? {} : { domain }),
          })
          .then(
            () => 1,
            () => 0,
          ),
      ),
  )
  return done.reduce<number>((a, b) => a + b, 0)
}

/** 사이트에 요청하지 않고, 그 출처의 빈 페이지에서 실행한다. */
async function atOrigin(ses: Session, origin: string, expression: string): Promise<unknown> {
  const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
  const wc = view.webContents
  const dbg = wc.debugger
  const { send } = cdpOf(view)
  let timer: NodeJS.Timeout | undefined
  try {
    dbg.attach('1.3')
    dbg.on('message', (_e, method, p) => {
      if (method !== 'Fetch.requestPaused') return
      const empty = {
        requestId: p.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'content-type', value: 'text/html' }],
        body: '',
      }
      send('Fetch.fulfillRequest', empty).catch(() => {})
    })
    const work = (async () => {
      // 아무 문서도 열지 않은 페이지는 CDP 명령에 답하지 않는다.
      await wc.loadURL('about:blank')
      await send('Network.enable')
      // 사이트가 심어 둔 service worker가 자기 화면을 대신 내지 않게 한다.
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
      await wc.loadURL(`${origin}/`)
      const r = await send('Runtime.evaluate', { expression, returnByValue: true })
      if (r.exceptionDetails) throw new Error('localStorage를 쓸 수 없다')
      return r.result.value as unknown
    })()
    work.catch(() => {})
    const late = new Promise<never>((_r, no) => {
      timer = setTimeout(() => no(new Error('빈 페이지가 열리지 않았다')), PAGE_MS)
    })
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
    if (isOpen(view, wc)) wc.close()
  }
}

/** 지금 문서의 localStorage를 모두 읽는 식. */
export const READ_STORAGE = 'Object.entries(localStorage)'
/** 글이 이보다 길면 로그인 정보가 아니라 사이트의 자료로 보고 옮기지 않는다. */
const MAX_CHARS = 1_000_000

export function entriesOf(raw: unknown): Entries {
  if (!Array.isArray(raw)) return []
  const all = raw.filter(
    (e): e is [string, string] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string',
  )
  return all.reduce((n, [k, v]) => n + k.length + v.length, 0) > MAX_CHARS ? [] : all
}

export async function writeStorage(ses: Session, storage: Record<string, Entries>, keep = false): Promise<number> {
  let n = 0
  await each(Object.entries(storage), async ([origin, entries]) => {
    if (!entries.length) return
    const one = keep ? 'if (localStorage.getItem(k) === null) localStorage.setItem(k, v)' : 'localStorage.setItem(k, v)'
    const done = await atOrigin(ses, origin, `for (const [k, v] of ${JSON.stringify(entries)}) { ${one} }`).then(
      () => true,
      () => false,
    )
    if (done) n += entries.length
  })
  return n
}

/** 한 사이트의 로그인만 옮긴다. origins는 그 저장소에서 연 적이 있는 출처다. 넣은 수와 옮긴 localStorage를 준다. */
export async function copySite(
  from: Session,
  to: Session,
  site: string,
  origins: Iterable<string>,
): Promise<{ count: number; storage: Login['storage'] }> {
  const cookies = await readCookies(from, site)
  const storage: Login['storage'] = {}
  await each(
    [...origins].filter((o) => belongs(URL.parse(o)?.hostname ?? '', site)),
    async (o) => {
      storage[o] = entriesOf(await atOrigin(from, o, READ_STORAGE).catch(() => []))
    },
  )
  const count = (await writeCookies(to, cookies)) + (await writeStorage(to, storage))
  // 쿠키가 있는데 하나도 넣지 못했으면 "저장된 로그인이 없다"가 아니라 실패다.
  if (count === 0 && cookies.length > 0) throw new Error('로그인 정보를 복사하지 못했다.')
  return { count, storage }
}

async function each<T>(all: T[], fn: (x: T) => Promise<void>): Promise<void> {
  const rest = [...all]
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, rest.length) }, async () => {
      for (let x = rest.shift(); x !== undefined; x = rest.shift()) await fn(x)
    }),
  )
}
