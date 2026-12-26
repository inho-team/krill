import { OrcaRpcError } from '@pitter/orca-client'
import type { ServerMessage } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { startTestServer, TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function open(over: Partial<OrcaDeps> = {}) {
  const t = await startTestServer(over)
  close = t.server.close
  const res = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
  })
  const hostId = ((await res.json()) as { id: string }).id
  const screen = async () => {
    const ws = new WebSocket(`${t.server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, {
      headers: { origin: t.server.url },
    })
    const got: ServerMessage[] = []
    ws.on('message', (m) => got.push(JSON.parse(String(m)) as ServerMessage))
    await new Promise((r) => ws.once('open', r))
    const until = async (pred: (m: ServerMessage) => boolean) => {
      for (let i = 0; i < 100; i++) {
        const m = got.find(pred)
        if (m) return m
        await new Promise((r) => setTimeout(r, 10))
      }
      throw new Error(`no message came: ${JSON.stringify(got.map((m) => m.type))}`)
    }
    return { ws, got, until, send: (m: object) => ws.send(JSON.stringify({ v: 1, ...m })) }
  }
  return { ...t, hostId, screen }
}

const resizes = (t: { fake: { agentCalls: { method: string; args: unknown[] }[] } }) =>
  t.fake.agentCalls.filter((c) => c.method === 'resizeForClient').map((c) => c.args)

test('phone attach fits and desktop viewer gets terminal.fit', async () => {
  const t = await open()
  const desk = await t.screen()
  desk.send({ type: 'terminal.attach', reqId: 'r1', hostId: t.hostId, terminalId: 'term-1', cols: 120, rows: 40 })
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r2',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  expect(await desk.until((m) => m.type === 'terminal.fit')).toMatchObject({ mode: 'phone', cols: 40, rows: 20 })
  expect(resizes(t)).toEqual([['term-1', { cols: 40, rows: 20 }]])
  // A size change on the phone screen adjusts the phone size (not the desktop viewport).
  phone.send({ type: 'terminal.resize', hostId: t.hostId, terminalId: 'term-1', cols: 44, rows: 22 })
  await desk.until((m) => m.type === 'terminal.fit' && m.cols === 44)
  desk.ws.close()
  phone.ws.close()
})

test('late desktop viewer learns current phone fit', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  const desk = await t.screen()
  desk.send({ type: 'terminal.attach', reqId: 'r1', hostId: t.hostId, terminalId: 'term-1', cols: 120, rows: 40 })
  expect(await desk.until((m) => m.type === 'terminal.fit')).toMatchObject({ mode: 'phone' })
  desk.ws.close()
  phone.ws.close()
})

test('desktop restore button restores now', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  phone.send({ type: 'terminal.restore', hostId: t.hostId, terminalId: 'term-1' })
  expect(await phone.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')).toMatchObject({ cols: 120 })
  expect(resizes(t).at(-1)).toEqual(['term-1', 'restore'])
  phone.ws.close()
})

test('input retries with the other client type when rejected', async () => {
  const sent: string[] = []
  const t = await open({
    sendInput: async (_c, _h, data, client) => {
      sent.push(`${client.type}:${data}`)
      if (client.type === 'desktop') throw new OrcaRpcError('terminal.send', 'runtime_error', 'mobile_input_floor')
    },
  })
  const s = await t.screen()
  s.send({ type: 'terminal.input', hostId: t.hostId, terminalId: 'term-1', data: 'ls\r' })
  for (let i = 0; i < 100 && sent.length < 2; i++) await new Promise((r) => setTimeout(r, 10))
  expect(sent).toEqual(['desktop:ls\r', 'mobile:ls\r'])
  expect(s.got.some((m) => m.type === 'error')).toBe(false)
  s.ws.close()
})

test('server close restores phone-fit terminals', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  await t.server.close()
  close = undefined
  expect(resizes(t).at(-1)).toEqual(['term-1', 'restore'])
})

test('detach during slow attach leaves no phone viewer', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  const t = await open({
    openTerminalStream: async () => {
      await gate
      return { close: () => undefined }
    },
  })
  const phone = await t.screen()
  const attach = { type: 'terminal.attach', reqId: 'r', hostId: t.hostId, terminalId: 'term-1', cols: 40, rows: 20 }
  phone.send({ ...attach, phone: true })
  await new Promise((r) => setTimeout(r, 30))
  phone.send({ type: 'terminal.detach', hostId: t.hostId, terminalId: 'term-1' })
  await new Promise((r) => setTimeout(r, 30))
  release()
  await new Promise((r) => setTimeout(r, 50))
  // A desktop screen that attached late is not left with the phone size.
  const desk = await t.screen()
  desk.send({ ...attach, reqId: 'r2', cols: 120, rows: 40 })
  await new Promise((r) => setTimeout(r, 100))
  expect(desk.got.filter((m) => m.type === 'terminal.fit' && m.mode === 'phone')).toEqual([])
  expect(resizes(t).filter((a) => a[1] !== 'restore')).toEqual([])
  phone.ws.close()
  desk.ws.close()
})

test('phone resize after desktop restore does not move desktop viewport', async () => {
  const viewports: unknown[] = []
  const t = await open({
    updateViewport: async (...a: unknown[]) => {
      viewports.push(a.slice(1))
      return {}
    },
  })
  const desk = await t.screen()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'phone')
  desk.send({ type: 'terminal.restore', hostId: t.hostId, terminalId: 'term-1' })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')
  phone.send({ type: 'terminal.resize', hostId: t.hostId, terminalId: 'term-1', cols: 44, rows: 22 })
  await new Promise((r) => setTimeout(r, 100))
  expect(viewports).toEqual([])
  expect(resizes(t).at(-1)).toEqual(['term-1', 'restore'])
  desk.ws.close()
  phone.ws.close()
})
