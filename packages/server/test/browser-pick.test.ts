import type { Cdp, Picked } from '@pitter/browser'
import { expect, test } from 'vitest'
import { BrowserAgents, type Driver } from '../src/browser/browser-agent.js'
import { BrowserPicker } from '../src/browser/browser-pick.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const PICKED: Picked = {
  url: 'https://a.example/',
  selector: '#b',
  html: '<button id="b">Save</button>',
  styles: {},
  rect: { x: 1, y: 2, width: 30, height: 40 },
  secret: false,
}
const live = () => new AbortController().signal
const code = (c: string) => expect.objectContaining({ code: c })
const soon = () => new Promise((r) => setTimeout(r, 10))

async function rig() {
  const fake = fakeBrowser()
  const store = { getSetting: <T>(_k: string, f: T) => f, setSetting: () => {} }
  /** The hand that supplies the pick. When the signal arrives it ends as if nothing was picked. */
  let choose: (p: Picked | undefined) => void = () => {}
  const marks: string[][] = []
  const driver: Driver = {
    run: async () => ({ receipt: {} }),
    control: async () => {},
    input: () => {},
    measure: () => Promise.reject(new Error('not measured')),
    pickOne: (signal) =>
      new Promise((r) => {
        choose = r
        signal.addEventListener('abort', () => r(undefined))
      }),
    stepOne: async () => PICKED,
    mark: async (m) => void marks.push(m.map((x) => x.label)),
    pickAt: async () => undefined,
    stepAt: async () => undefined,
    dispose: () => {},
  }
  const browser = new BrowserService({ store, host: fake.host, pitterPorts: () => [] })
  const agents = new BrowserAgents({ browser, store, attach: async () => driver })
  const picker = new BrowserPicker(browser, agents)
  const { id } = agents.create({ name: 'Research' })
  await agents.act(agents.start(id).id, { open: 'https://a.example/' })
  fake.events.state(`${id}-p1`, { url: 'https://a.example/', loading: false })
  return { fake, browser, agents, picker, marks, id, page: `${id}-p1`, choose: (p?: Picked) => choose(p) }
}

/** The CDP attached to my tab. Turning on inspection counts as pressing Esc at once. */
const escape = (): Cdp => {
  const all = new Set<Parameters<Cdp['on']>[0]>()
  return {
    send: async (method, p) => {
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f', loaderId: 'l', url: '' } } }
      if (method === 'Overlay.setInspectMode' && (p as { mode: string }).mode !== 'none')
        setTimeout(() => all.forEach((l) => l('Overlay.inspectModeCanceled', {})), 1)
      return {}
    },
    on: (l) => {
      all.add(l)
      return () => void all.delete(l)
    },
  }
}

test('attaches to my tab only while picking and detaches at the end', async () => {
  const { fake, browser, picker } = await rig()
  browser.openMine('https://me.example/')
  fake.calls.length = 0
  fake.inspected = escape()
  expect(await picker.pick('me-p1', live())).toBeUndefined()
  // Presses are blocked from before inspection turns on until after it turns off.
  expect(fake.calls).toEqual(['hold me-p1', 'focus me-p1', 'inspect me-p1', 'inspect done me-p1', 'release me-p1'])
  // Keys are blocked only when picking to copy.
  fake.calls.length = 0
  await picker.pick('me-p1', live(), true)
  expect(fake.calls[0]).toBe('hold me-p1 keys')
  // It detaches even on a failure after attaching.
  fake.calls.length = 0
  fake.inspected = { send: () => Promise.reject(new Error('broken')), on: () => () => {} }
  await expect(picker.pick('me-p1', live())).rejects.toThrow('broken')
  expect(fake.calls.slice(-2)).toEqual(['inspect done me-p1', 'release me-p1'])
})

test('picking in a space that was taken over also gives a picture, and the address for an iframe', async () => {
  const { agents, picker, id, page, choose } = await rig()
  await agents.take(id)
  const one = picker.pick(page, live())
  await soon()
  choose(PICKED)
  expect(await one).toEqual({
    url: 'https://a.example/',
    selector: '#b',
    html: PICKED.html,
    styles: {},
    image: 'aW1n',
  })
  const two = picker.pick(page, live())
  await soon()
  choose({ ...PICKED, url: 'https://pay.example/' })
  expect(await two).toMatchObject({ url: 'https://a.example/', frame: 'https://pay.example/' })
})

test('does not capture a spot where a secret value shows as text', async () => {
  const { agents, fake, picker, id, page, choose } = await rig()
  await agents.take(id)
  const one = picker.pick(page, live())
  await soon()
  choose({ ...PICKED, secret: true })
  const got = await one
  expect(got).toMatchObject({ noImage: 'secret' })
  expect(got).not.toHaveProperty('image')
  expect(fake.calls.some((c) => c.startsWith('shot'))).toBe(false)
})

test('cannot pick in a space controlled by the agent or a remote screen', async () => {
  const { agents, picker, id, page } = await rig()
  await expect(picker.pick(page, live())).rejects.toThrow(code('page_closed'))
  await agents.take(id, true)
  await expect(picker.pick(page, live())).rejects.toThrow(code('page_closed'))
  await expect(picker.pick('me-p9', live())).rejects.toThrow(code('page_closed'))
})

test('the next pick starts even if the previous one hangs', async () => {
  const { fake, agents, picker, id, page, choose } = await rig()
  await agents.take(id)
  const shot = fake.host.shot
  fake.host.shot = () => new Promise(() => {})
  void picker.pick(page, live())
  await soon()
  choose(PICKED)
  await soon()
  fake.host.shot = shot
  const next = picker.pick(page, live())
  await new Promise((r) => setTimeout(r, 2200))
  choose(PICKED)
  expect(await Promise.race([next, soon()])).toMatchObject({ selector: '#b', image: 'aW1n' })
})

test('the previous pick ends when a phone takes over, the space ends or another pick starts', async () => {
  const { agents, picker, id, page, choose } = await rig()
  await agents.take(id)
  const a = picker.pick(page, live())
  await soon()
  const b = picker.pick(page, live())
  expect(await a).toBeUndefined()
  await soon()
  await agents.take(id, true)
  expect(await b).toBeUndefined()
  await agents.take(id)
  const c = picker.pick(page, live())
  await soon()
  await agents.finish(id)
  expect(await c).toBeUndefined()
  choose()
})

test('numbers already attached are cleared before the picture is taken, and numbers that arrive during a pick are attached after it', async () => {
  const { agents, fake, picker, marks, id, page, choose } = await rig()
  await agents.take(id)
  const mark = (label: string) => ({ label, selector: '#b' })
  // If none were attached there is nothing to clear.
  await picker.mark(page, [])
  expect(marks).toEqual([])
  await picker.mark(page, [mark('1')])
  const shot = fake.host.shot
  fake.host.shot = async (...a) => {
    marks.push(['shot'])
    return shot(...a)
  }
  const one = picker.pick(page, live())
  await soon()
  const later = picker.mark(page, [mark('1'), mark('2')])
  await soon()
  choose(PICKED)
  await one
  await later
  expect(marks).toEqual([['1'], [], ['shot'], ['1', '2']])
})

test('picking again ends the previous pick at once even with numbers waiting', async () => {
  const { agents, picker, id, page, choose } = await rig()
  await agents.take(id)
  const one = picker.pick(page, live())
  await soon()
  const later = picker.mark(page, [])
  const two = picker.pick(page, live())
  expect(await Promise.race([one.then(() => 'done'), new Promise((r) => setTimeout(r, 500, 'stuck'))])).toBe('done')
  await later
  await soon()
  choose(PICKED)
  expect(await two).toMatchObject({ selector: '#b' })
})

test('moving to an outer element gives no picture, and a page that cannot be picked is refused', async () => {
  const { agents, picker, id, page } = await rig()
  await expect(picker.step(page, { from: 'f:5', to: 'parent' })).rejects.toThrow(code('page_closed'))
  await agents.take(id)
  expect(await picker.step(page, { from: 'f:5', to: 'parent' })).toEqual({
    url: 'https://a.example/',
    selector: '#b',
    html: PICKED.html,
    styles: {},
    noImage: 'failed',
  })
})
