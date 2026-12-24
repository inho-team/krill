import { DEFAULT_SETTINGS, type EngineUsage } from '@pitter/protocol'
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
  const req = (path: string, init: RequestInit = {}) =>
    fetch(`${t.server.url}${path}`, {
      ...init,
      headers: { ...t.auth, 'content-type': 'application/json', ...init.headers },
    })
  return { ...t, req }
}

test('settings start at defaults and PATCH keeps other fields', async () => {
  const { req } = await rig()
  expect(await (await req('/api/v1/settings')).json()).toEqual(DEFAULT_SETTINGS)
  const r = await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ notify: { dnd: true } }) })
  expect(r.status).toBe(200)
  const after = (await (await req('/api/v1/settings')).json()) as typeof DEFAULT_SETTINGS
  expect(after.notify).toEqual({ ...DEFAULT_SETTINGS.notify, dnd: true })
  expect(after.theme).toBe('dark')
  const input = { theme: 'light', sendKey: 'modEnter', cursorBlink: false, cursorStyle: 'bar', scrollback: 10000 }
  await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(input) })
  const again = (await (await req('/api/v1/settings')).json()) as typeof DEFAULT_SETTINGS
  expect(again).toMatchObject({ ...input, notify: { dnd: true } })
})

test('bad settings PATCH is a bad request', async () => {
  const { req } = await rig()
  const r = await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ theme: 'x' }) })
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'bad_request' })
})

test('usage comes from orca and refresh=1 asks orca to refresh', async () => {
  const engines: EngineUsage[] = [{ engine: 'claude', status: 'ok', plan: 'max', windows: [] }]
  const seen: unknown[] = []
  const { req } = await rig({
    usage: {
      get: async (_c, o) => {
        seen.push(o)
        return engines
      },
    },
  })
  const host = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const r = await req(`/api/v1/hosts/${host.id}/usage`)
  expect(await r.json()).toEqual({ hostId: host.id, engines })
  await req(`/api/v1/hosts/${host.id}/usage?refresh=1`)
  expect(seen).toEqual([{ refresh: false }, { refresh: true }])
  expect((await req('/api/v1/hosts/nope/usage')).status).toBe(404)
})

test('host summaries carry latency', async () => {
  const { req } = await rig()
  await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }) })
  await new Promise((r) => setTimeout(r, 20))
  const list = (await (await req('/api/v1/hosts')).json()) as { latencyMs?: number }[]
  expect(list[0]?.latencyMs).toBe(12)
})
