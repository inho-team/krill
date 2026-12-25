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

test('지금 설정과 막고 있는지를 준다', async () => {
  const { app } = rig()
  expect(await (await app.request('/api/v1/awake')).json()).toEqual({
    supported: true,
    mode: 'on',
    screen: false,
    active: true,
  })
})

test('바꾸면 바뀐 상태를 답하고 다음에도 그 값을 준다', async () => {
  const { app, put } = rig()
  const r = await put({ mode: 'off', screen: true })
  expect(r.status).toBe(200)
  expect(await r.json()).toEqual({ supported: true, mode: 'off', screen: true, active: false })
  expect(await (await app.request('/api/v1/awake')).json()).toMatchObject({ mode: 'off', screen: true })
})

test('모르는 값은 받지 않고 설정을 그대로 둔다', async () => {
  const { app, put } = rig()
  for (const body of [{ mode: 'always', screen: false }, { mode: 'off' }, { mode: 'off', screen: false, more: 1 }, 1]) {
    const r = await put(body)
    expect(r.status).toBe(400)
    expect(await r.json()).toMatchObject({ code: 'bad_request' })
  }
  expect(await (await app.request('/api/v1/awake')).json()).toMatchObject({ mode: 'on' })
})

test('데스크톱 앱 없이 띄운 서버는 못 한다고 답한다', async () => {
  const { app, put } = rig(false)
  expect(await (await app.request('/api/v1/awake')).json()).toEqual({ supported: false })
  const r = await put({ mode: 'off', screen: false })
  expect(r.status).toBe(404)
  expect(await r.json()).toMatchObject({ code: 'not_found' })
})

test('등록한 폰만 외부 포트에서 보고 바꾼다', async () => {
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
