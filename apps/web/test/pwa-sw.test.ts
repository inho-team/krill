import { expect, test } from 'vitest'
import { shouldRegister } from '../src/pwa/register.js'
import { cacheVersion, swSource } from '../src/pwa/sw-source.js'

const ORIGIN = 'https://mac.tail1.ts.net:47843'

/** Runs sw.js with fake self and caches and collects its event handlers. */
function runSw(
  src: string,
  existing: string[] = [],
  fetchFn: (req: unknown, init?: RequestInit) => Promise<unknown> = async () => 'network',
) {
  const handlers: Record<string, (e: unknown) => void> = {}
  const stores = new Map<string, Map<string, unknown>>(existing.map((n) => [n, new Map()]))
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map())
      const m = stores.get(name)!
      return {
        addAll: async (reqs: (string | Request)[]) =>
          reqs.forEach((u) => {
            const path = typeof u === 'string' ? u : new URL(u.url).pathname
            m.set(path, `body:${path}`)
          }),
        put: async (req: { url: string } | string, res: unknown) => m.set(typeof req === 'string' ? req : req.url, res),
        match: async (req: { url: string } | string) => m.get(typeof req === 'string' ? req : req.url),
      }
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async () => undefined,
  }
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  }
  new Function('self', 'caches', 'fetch', 'Request', src)(self, caches, fetchFn, Request)
  const waitFor = async (type: string, extra: object = {}) => {
    let p: Promise<unknown> = Promise.resolve()
    handlers[type]!({ ...extra, waitUntil: (x: Promise<unknown>) => (p = x) })
    await p
  }
  return { handlers, stores, waitFor }
}

test('cacheVersion is order independent and 12 chars', () => {
  expect(cacheVersion(['b', 'a'])).toBe(cacheVersion(['a', 'b']))
  expect(cacheVersion(['a'])).toHaveLength(12)
})

test('install precaches the shell into pitter-<version>', async () => {
  const sw = runSw(swSource('v1', ['/', '/index.html', '/assets/a.js']))
  await sw.waitFor('install')
  expect([...sw.stores.get('pitter-v1')!.keys()].sort()).toEqual(['/', '/assets/a.js', '/index.html'])
})

test('activate removes only our old caches', async () => {
  const sw = runSw(swSource('v1', ['/']), ['krill-v0', 'pitter-v0', 'pitter-v1', 'other'])
  await sw.waitFor('activate')
  expect([...sw.stores.keys()].sort()).toEqual(['other', 'pitter-v1'])
})

test('api fetches are left to the network', () => {
  const sw = runSw(swSource('v1', ['/']))
  let responded = false
  sw.handlers.fetch!({
    request: { url: `${ORIGIN}/api/v1/hosts`, mode: 'cors' },
    respondWith: () => (responded = true),
  })
  expect(responded).toBe(false)
})

test('shouldRegister only for the external browser build', () => {
  const base = { token: false, mock: false, dev: false, remote: false, supported: true }
  expect(shouldRegister(base)).toBe(true)
  // Not registered in Windows remote windows, since the cache would hide that the server is off and block the return to the connection screen.
  expect(shouldRegister({ ...base, remote: true })).toBe(false)
  expect(shouldRegister({ ...base, token: true })).toBe(false)
  expect(shouldRegister({ ...base, mock: true })).toBe(false)
  expect(shouldRegister({ ...base, dev: true })).toBe(false)
  expect(shouldRegister({ ...base, supported: false })).toBe(false)
})

/** Sends navigation and asset fetch events and returns the response given to respondWith. */
async function respond(sw: ReturnType<typeof runSw>, path: string, mode: string) {
  let out: Promise<unknown> | undefined
  sw.handlers.fetch!({
    request: { url: `${ORIGIN}${path}`, mode, method: 'GET' },
    respondWith: (p: Promise<unknown>) => (out = p),
    waitUntil: () => {},
  })
  return out
}

test('navigation falls back to the cached shell when tailscale answers 502', async () => {
  const sw = runSw(swSource('v1', ['/index.html']), [], async () => new Response('bad gateway', { status: 502 }))
  await sw.waitFor('install')
  expect(await respond(sw, '/', 'navigate')).toBe('body:/index.html')
})

test('navigation and precache bypass the http cache', async () => {
  const inits: (RequestInit | undefined)[] = []
  const cacheModes: string[] = []
  const sw = runSw(swSource('v1', ['/index.html']), [], async (req, init) => {
    inits.push(init)
    return new Response('<html>', { status: 200 })
  })
  await sw.waitFor('install')
  const precached = [...sw.stores.get('pitter-v1')!.keys()]
  expect(precached).toEqual(['/index.html'])
  await respond(sw, '/', 'navigate')
  for (const i of inits) cacheModes.push(String(i?.cache))
  expect(cacheModes).toEqual(['no-cache'])
})

test('html answered for a missing asset is not cached', async () => {
  const sw = runSw(
    swSource('v1', []),
    [],
    async () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  )
  await respond(sw, '/assets/old-abc.js', 'cors')
  await new Promise((r) => setTimeout(r, 0))
  expect(sw.stores.get('pitter-v1')!.has(`${ORIGIN}/assets/old-abc.js`)).toBe(false)
})

test('a real asset is cached on first use', async () => {
  const sw = runSw(
    swSource('v1', []),
    [],
    async () => new Response('export {}', { status: 200, headers: { 'content-type': 'text/javascript' } }),
  )
  await respond(sw, '/assets/noto-1.woff2', 'cors')
  await new Promise((r) => setTimeout(r, 0))
  expect(sw.stores.get('pitter-v1')!.has(`${ORIGIN}/assets/noto-1.woff2`)).toBe(true)
})
