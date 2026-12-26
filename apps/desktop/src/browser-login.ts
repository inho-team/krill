// Reads the cookies and localStorage of one store and puts them in another. Values are never included in logs or errors.
import { WebContentsView, type Session } from 'electron'
import { cdpOf, isOpen } from './browser-cdp.js'
import type { Login, SavedCookie } from './login-store.js'

type Entries = [string, string][]
const PAGE_MS = 5000
const AT_ONCE = 6

/** Whether a cookie's domain or a host belongs to this site. The site is a registrable domain, so subdomains count too. */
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

/** Returns the number inserted. With keep, existing cookies are not overwritten. */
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

/** Runs on a blank page of that origin without sending a request to the site. */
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
      // A page that has never opened a document does not answer CDP commands.
      await wc.loadURL('about:blank')
      await send('Network.enable')
      // Keeps a service worker installed by the site from serving its own page instead.
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
      await wc.loadURL(`${origin}/`)
      const r = await send('Runtime.evaluate', { expression, returnByValue: true })
      if (r.exceptionDetails) throw new Error('Cannot use localStorage')
      return r.result.value as unknown
    })()
    work.catch(() => {})
    const late = new Promise<never>((_r, no) => {
      timer = setTimeout(() => no(new Error('The blank page did not open')), PAGE_MS)
    })
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
    if (isOpen(view, wc)) wc.close()
  }
}

/** Expression that reads all localStorage of the current document. */
export const READ_STORAGE = 'Object.entries(localStorage)'
/** Text longer than this is treated as the site's data, not login info, and is not moved. */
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

/** Moves the logins of one site only. origins are the origins ever opened in that store. Returns the number inserted and the localStorage moved. */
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
  // If there are cookies but none could be inserted, that is a failure, not "no saved login".
  if (count === 0 && cookies.length > 0) throw new Error('Could not copy the login info.')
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
