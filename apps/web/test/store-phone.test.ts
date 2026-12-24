import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { shouldPhoneFit } from '../src/mobile/layout.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const sink = { reset: () => {}, write: () => {}, ended: () => {} }

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  return { fake, store }
}

test('phone pane attaches with phone flag and phone size', async () => {
  const { fake, store } = await setup()
  store.connectPane({ hostId: 'h1', terminalId: 'term-1' }, { cols: 40, rows: 20 }, sink, { phone: true })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'terminal.attach', cols: 40, rows: 20, phone: true })
  store.connectPane({ hostId: 'h1', terminalId: 'term-2' }, { cols: 120, rows: 40 }, sink)
  expect(fake.sent.at(-1)).not.toHaveProperty('phone')
})

test('fit message updates pane fit state', async () => {
  const { fake, store } = await setup()
  fake.emit({ v: 1, type: 'terminal.fit', hostId: 'h1', terminalId: 'term-1', mode: 'phone', cols: 40, rows: 20 })
  expect(store.fitOf('h1', 'term-1')).toMatchObject({ mode: 'phone', cols: 40 })
  store.restoreTerminal({ hostId: 'h1', terminalId: 'term-1' })
  expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'terminal.restore', hostId: 'h1', terminalId: 'term-1' })
  fake.emit({ v: 1, type: 'terminal.fit', hostId: 'h1', terminalId: 'term-1', mode: 'desktop', cols: 120, rows: 40 })
  expect(store.fitOf('h1', 'term-1')).toBeUndefined()
})

test('narrow desktop window uses mobile layout without phone fit', () => {
  expect(shouldPhoneFit({ kind: 'local' }, true)).toBe(false)
  expect(shouldPhoneFit({ kind: 'device' }, true)).toBe(true)
  expect(shouldPhoneFit({ kind: 'device' }, false)).toBe(false)
})

test('desktop pane resends its size when fit returns to desktop', async () => {
  const { fake, store } = await setup()
  store.connectPane({ hostId: 'h1', terminalId: 'term-1' }, { cols: 120, rows: 40 }, sink)
  store.connectPane({ hostId: 'h1', terminalId: 'term-2' }, { cols: 40, rows: 20 }, sink, { phone: true })
  fake.sent.length = 0
  fake.emit({ v: 1, type: 'terminal.fit', hostId: 'h1', terminalId: 'term-1', mode: 'desktop', cols: 40, rows: 20 })
  fake.emit({ v: 1, type: 'terminal.fit', hostId: 'h1', terminalId: 'term-2', mode: 'desktop', cols: 40, rows: 20 })
  expect(fake.sent).toEqual([
    { v: 1, type: 'terminal.resize', hostId: 'h1', terminalId: 'term-1', cols: 120, rows: 40 },
  ])
})
