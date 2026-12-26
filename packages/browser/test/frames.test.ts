import { expect, test } from 'vitest'
import { Frames } from '../src/frames.js'
import { page } from './fake-page.js'

const follows = (sent: { method: string }[]) => sent.filter((s) => s.method === 'Target.setAutoAttach').length
const tick = () => new Promise((r) => setTimeout(r, 0))

// Turning on auto-attach while an iframe is opening freezes that iframe and the page never finishes loading.
test('attaches to a loading page right away, but to iframes only after loading ends', async () => {
  const { cdp, sent } = page()
  let end = () => {}
  const loading = new Promise<void>((r) => (end = r))
  const frames = new Frames({ ...cdp, loaded: () => loading }, async () => {})
  await frames.start()
  await tick()
  expect(follows(sent)).toBe(0)
  end()
  await tick()
  expect(follows(sent)).toBe(1)
})

test('does not attach to iframes if the work ended before loading did', async () => {
  const { cdp, sent } = page()
  let end = () => {}
  const loading = new Promise<void>((r) => (end = r))
  const frames = new Frames({ ...cdp, loaded: () => loading }, async () => {})
  await frames.start()
  frames.dispose()
  end()
  await tick()
  expect(follows(sent)).toBe(0)
})

test('tells the setup side whether the iframe was already open', async () => {
  const { cdp, emit } = page()
  const got: [string | undefined, boolean][] = []
  const frames = new Frames({ ...cdp, loaded: () => undefined }, async (s, open) => void got.push([s, open]))
  await frames.start()
  emit('Target.attachedToTarget', { sessionId: 'new', waitingForDebugger: true })
  emit('Target.attachedToTarget', { sessionId: 'old', waitingForDebugger: false })
  await tick()
  expect(got).toEqual([
    [undefined, false],
    ['new', false],
    ['old', true],
  ])
})
