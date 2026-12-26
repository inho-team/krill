import { OrcaRpcError } from '@pitter/orca-client'
import { afterEach, expect, test } from 'vitest'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig(over: Parameters<typeof startTestServer>[0] = {}) {
  const t = await startTestServer(over)
  close = t.server.close
  const add = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
  })
  const host = (await add.json()) as { id: string }
  const get = (query: string, init: RequestInit = {}, id = host.id) =>
    fetch(`${t.server.url}/api/v1/hosts/${id}/visual?${query}`, { headers: t.auth, ...init })
  return { ...t, get }
}

test('reads a picture and gives it unchanged', async () => {
  const { get, fake } = await rig()
  const r = await get(`session=${encodeURIComponent('s:1/é')}&file=a.html&lang=en`)
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect(r.headers.get('content-type')).toMatch(/^application\/json/)
  expect(await r.json()).toEqual({ ok: true, html: '<p>picture</p>', isolated: false, links: [] })
  expect(fake.agentCalls).toContainEqual({ method: 'readAgentVisual', args: ['s:1/é', 'a.html', 'en'] })
  for (const lang of ['', '&lang=fr']) await get(`session=s&file=b.html${lang}`)
  expect(fake.agentCalls.filter((c) => c.args[1] === 'b.html').map((c) => c.args[2])).toEqual(['ko', 'ko'])
})

test('missing values, an unknown device and authentication', async () => {
  const { get, server, auth } = await rig()
  for (const q of ['session=s', 'file=a.html']) {
    const r = await get(q)
    expect(r.status).toBe(400)
    expect(await r.json()).toMatchObject({ code: 'bad_request' })
  }
  expect((await get('session=s&file=a.html', {}, 'nope')).status).toBe(404)
  expect((await get('session=s&file=a.html', { headers: {} })).status).toBe(401)
  // It is not in the command routes for agents.
  expect([401, 404]).toContain((await fetch(`${server.url}/cli/v1/visual`, { headers: auth })).status)
})

test('an orca error is 502, and the file name is not left in the logs', async () => {
  const { get, logs } = await rig({
    readAgentVisual: async () => {
      throw new OrcaRpcError('agentSession.readVisual', 'runtime_error', 'disconnected')
    },
  })
  const r = await get('session=s&file=secret-plan.html')
  expect(r.status).toBe(502)
  expect(await r.json()).toMatchObject({ code: 'orca_error', orcaMethod: 'agentSession.readVisual' })
  expect(logs.join('\n')).not.toContain('secret-plan')
})

test('when the screen cuts the request, reading stops too', async () => {
  let seen: AbortSignal | undefined
  const { get } = await rig({
    readAgentVisual: (_c, _s, _f, o) => {
      seen = o.signal
      return new Promise((_ok, fail) => o.signal?.addEventListener('abort', () => fail(new Error('aborted'))))
    },
  })
  const stop = new AbortController()
  const pending = get('session=s&file=a.html', { signal: stop.signal }).catch(() => undefined)
  await expect.poll(() => seen).toBeDefined()
  stop.abort()
  await pending
  await expect.poll(() => seen?.aborted).toBe(true)
})

test('pictures attached to messages are read only for an open chat', async () => {
  const { auth, fake, get } = await rig()
  const { url } = await get('session=s&file=a.html')
  const at = url.replace(/visual\?.*/, 'chat-image')
  const read = (q: string, headers: Record<string, string> = auth) => fetch(`${at}?${q}`, { headers })
  for (const q of ['session=s&item=u1', 'session=s&index=0', 'session=s&item=u1&index=-1'])
    expect((await read(q)).status).toBe(400)
  expect((await read('session=s&item=u1&index=0', {})).status).toBe(401)
  const r = await read('session=s&item=u1&index=0')
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect(await r.json()).toEqual({ ok: false })
  expect(fake.agentCalls.some((c) => c.method === 'readChatImage')).toBe(false)
})

test('terminal pictures need authentication, cannot be looked up by path, and their responses are not cached', async () => {
  const { auth, get } = await rig()
  const { url } = await get('session=s&file=a.html')
  const route = url.replace(/visual\?.*/, 'terminal-image')
  const query = route + '?key=' + crypto.randomUUID() + '&index=0'
  expect((await fetch(query)).status).toBe(401)
  expect((await fetch(route + '?path=a.png&index=0', { headers: auth })).status).toBe(400)
  const response = await fetch(query, { headers: auth })
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toEqual({ ok: false })
})

test('makes a frame document for the phone app', async () => {
  const { server, auth, fake } = await rig()
  const hosts = (await (await fetch(`${server.url}/api/v1/hosts`, { headers: auth })).json()) as { id: string }[]
  const post = (body: unknown, id = hosts[0]!.id) =>
    fetch(`${server.url}/api/v1/hosts/${id}/visual-page`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const theme = { colorScheme: 'dark', tokens: { '--background': '#08090a' } }
  const r = await post({ session: 's', file: 'a.html', lang: 'en', theme })
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  const v = (await r.json()) as { ok: true; page: string; channel: string; isolated: boolean; links: string[] }
  expect(v).toMatchObject({ ok: true, isolated: false, links: [] })
  expect(v.channel).toMatch(/^[0-9a-f]{32}$/)
  expect(v.page).toContain('<p>picture</p>')
  expect(v.page).toContain(v.channel)
  expect(v.page).toContain('--background:#08090a')
  expect(fake.agentCalls).toContainEqual({ method: 'readAgentVisual', args: ['s', 'a.html', 'en'] })
  // Each document has a different mark.
  const again = (await (await post({ session: 's', file: 'a.html', theme })).json()) as { channel: string }
  expect(again.channel).not.toBe(v.channel)

  for (const bad of [
    { file: 'a.html', theme },
    { session: 's', file: 'a.html' },
    { session: 's', file: 'a.html', theme: { colorScheme: 'dark', tokens: { 'color;x': 'red' } } },
  ])
    expect((await post(bad)).status).toBe(400)
  expect((await post({ session: 's', file: 'a.html', theme }, 'nope')).status).toBe(404)
})

test('a picture that could not be read gives only the reason', async () => {
  const { server, auth } = await rig({ readAgentVisual: async () => ({ ok: false, reason: 'missing' }) })
  const hosts = (await (await fetch(`${server.url}/api/v1/hosts`, { headers: auth })).json()) as { id: string }[]
  const r = await fetch(`${server.url}/api/v1/hosts/${hosts[0]!.id}/visual-page`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's', file: 'a.html', theme: { colorScheme: 'light', tokens: {} } }),
  })
  expect(await r.json()).toEqual({ ok: false, reason: 'missing' })
})
