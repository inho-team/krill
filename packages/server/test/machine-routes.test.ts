import { Hono } from 'hono'
import { expect, test } from 'vitest'
import type { HostsService } from '../src/hosts/hosts-service.js'
import { mountMachineRoutes } from '../src/hosts/machine-routes.js'
import { fakeOrca } from './fake-orca.js'

function rig(opts: { unlocked?: boolean; capabilities?: string[] } = {}) {
  const fake = fakeOrca()
  const app = new Hono()
  const hosts = {
    machineFor: () => ({ conn: {}, machine: fake.deps.machine }),
    capabilities: () => opts.capabilities ?? [],
  } as unknown as HostsService
  mountMachineRoutes(app, hosts, () => opts.unlocked ?? true)
  const post = (path: string, body: unknown) =>
    app.request(`/api/v1/hosts/h1${path}`, { method: 'POST', body: JSON.stringify(body) })
  return { app, post, called: () => fake.agentCalls.filter((c) => c.method.startsWith('machine.')) }
}

test('reads ports and resources, and ends only the chosen process', async () => {
  const { app, post, called } = rig()
  expect(await (await app.request('/api/v1/hosts/h1/ports')).json()).toMatchObject({ ports: [{ port: 5173 }] })
  expect(await (await app.request('/api/v1/hosts/h1/resources')).json()).toMatchObject({ cores: 8 })
  expect(await (await post('/ports/stop', { pid: 42, port: 5173 })).json()).toEqual({ state: 'stopped' })
  for (const bad of [{ port: 5173 }, { pid: 0, port: 5173 }, { pid: 42, port: 70000 }, { pid: '42', port: 1 }])
    expect((await post('/ports/stop', bad)).status).toBe(400)
  expect(called()).toEqual([{ method: 'machine.stopPort', args: [{ pid: 42, port: 5173 }] }])
})

test('does not ask an orca that does not know updates', async () => {
  const get = async (capabilities: string[]) =>
    (await rig({ capabilities }).app.request('/api/v1/hosts/h1/cli-updates')).json()
  expect(await get([])).toEqual({ supported: false, updates: [] })
  expect(await get(['agent-cli-update.v1'])).toEqual({ supported: true, updates: [] })
})

test('from outside, the lock has to be opened to end or update anything', async () => {
  const shut = rig({ unlocked: false })
  expect((await shut.post('/ports/stop', { pid: 42, port: 5173 })).status).toBe(403)
  expect((await shut.post('/cli-updates', { agent: 'claude' })).status).toBe(403)
  expect(shut.called()).toEqual([])
  const open = rig()
  expect(await (await open.post('/cli-updates', { agent: 'claude' })).json()).toEqual({ state: 'done' })
  expect((await open.post('/cli-updates', { agent: 'claude; rm' })).status).toBe(400)
})
