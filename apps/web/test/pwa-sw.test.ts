import { expect, test } from 'vitest'
import { shouldRegister } from '../src/pwa/register.js'
import { cacheVersion, swSource } from '../src/pwa/sw-source.js'

const ORIGIN = 'https://mac.tail1.ts.net:47843'

/** sw.js를 가짜 self·caches로 실행해 이벤트 처리기를 모은다. */
function runSw(src: string, existing: string[] = []) {
  const handlers: Record<string, (e: unknown) => void> = {}
  const stores = new Map<string, Map<string, string>>(existing.map((n) => [n, new Map()]))
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map())
      const m = stores.get(name)!
      return {
        addAll: async (urls: string[]) => urls.forEach((u) => m.set(u, `body:${u}`)),
        put: async (req: { url: string } | string, res: string) => m.set(typeof req === 'string' ? req : req.url, res),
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
  const fetchFn = async () => 'network'
  new Function('self', 'caches', 'fetch', src)(self, caches, fetchFn)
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

test('install precaches the shell into krill-<version>', async () => {
  const sw = runSw(swSource('v1', ['/', '/index.html', '/assets/a.js']))
  await sw.waitFor('install')
  expect([...sw.stores.get('krill-v1')!.keys()].sort()).toEqual(['/', '/assets/a.js', '/index.html'])
})

test('activate removes only old krill caches', async () => {
  const sw = runSw(swSource('v1', ['/']), ['krill-v0', 'krill-v1', 'other'])
  await sw.waitFor('activate')
  expect([...sw.stores.keys()].sort()).toEqual(['krill-v1', 'other'])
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
  const base = { token: false, mock: false, dev: false, supported: true }
  expect(shouldRegister(base)).toBe(true)
  expect(shouldRegister({ ...base, token: true })).toBe(false)
  expect(shouldRegister({ ...base, mock: true })).toBe(false)
  expect(shouldRegister({ ...base, dev: true })).toBe(false)
  expect(shouldRegister({ ...base, supported: false })).toBe(false)
})
