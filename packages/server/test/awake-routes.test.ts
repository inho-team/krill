import type { AwakeSetting } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { mountAwakeRoutes } from '../src/agents/awake-routes.js'
import { pair, start } from './external-fixture.js'

function rig(supported = true) {
  let setting: AwakeSetting = { mode: 'on', screen: false }
  const app = new Hono()
  mountAwakeRoutes(
    app,
    supported
      ? {
          get: () => ({ ...setting, active: setting.mode === 'on' }),
          set: (s) => ((setting = s), { ...s, active: s.mode === 'on' }),
        }
      : undefined,
  )
  const put = (body: unknown) =>
    app.request('/api/v1/awake', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { app, put }
}

test('gives the current setting and whether sleep is being prevented', async () => {
  const { app } = rig()
  expect(await (await app.request('/api/v1/awake')).json()).toEqual({
    supported: true,
    mode: 'on',
    screen: false,
    active: true,
  })
})

test('answers a change with the new state and gives the same value next time', async () => {
  const { app, put } = rig()
  const r = await put({ mode: 'off', screen: true })
  expect(r.status).toBe(200)
  expect(await r.json()).toEqual({ supported: true, mode: 'off', screen: true, active: false })
  expect(await (await app.request('/api/v1/awake')).json()).toMatchObject({ mode: 'off', screen: true })
})

test('rejects an unknown value and leaves the setting alone', async () => {
  const { app, put } = rig()
  for (const body of [{ mode: 'always', screen: false }, { mode: 'off' }, { mode: 'off', screen: false, more: 1 }, 1]) {
    const r = await put(body)
    expect(r.status).toBe(400)
    expect(await r.json()).toMatchObject({ code: 'bad_request' })
  }
  expect(await (await app.request('/api/v1/awake')).json()).toMatchObject({ mode: 'on' })
})

test('a server started without the desktop app answers that it cannot do this', async () => {
  const { app, put } = rig(false)
  expect(await (await app.request('/api/v1/awake')).json()).toEqual({ supported: false })
  const r = await put({ mode: 'off', screen: false })
  expect(r.status).toBe(404)
  expect(await r.json()).toMatchObject({ code: 'not_found' })
})

test('only a registered phone can see and change it from the external port', async () => {
  let setting: AwakeSetting = { mode: 'agents', screen: false }
  const t = await start('ok', undefined, {
    awake: { get: () => ({ ...setting, active: false }), set: (s) => ((setting = s), { ...s, active: true }) },
  })
  const { port } = await t.enable()
  const url = `http://127.0.0.1:${port}/api/v1/awake`
  expect((await fetch(url)).status).toBe(401)
  const put = (headers: Record<string, string>) =>
    fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ mode: 'on', screen: true }),
    })
  expect((await put({})).status).toBe(401)
  expect(setting.mode).toBe('agents')

  const { cookie } = await pair(t, `http://127.0.0.1:${port}`)
  expect(await (await fetch(url, { headers: { cookie } })).json()).toMatchObject({ supported: true, mode: 'agents' })
  expect(await (await put({ cookie })).json()).toEqual({ supported: true, mode: 'on', screen: true, active: true })
  expect(setting).toEqual({ mode: 'on', screen: true })
})
