import type { Cdp, Picked } from '@pitter/browser'
import { expect, test } from 'vitest'
import { BrowserAgents, type Driver } from '../src/browser/browser-agent.js'
import { BrowserPicker } from '../src/browser/browser-pick.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const PICKED: Picked = {
  url: 'https://a.example/',
  selector: '#b',
  html: '<button id="b">저장</button>',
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
  /** 고른 것을 넣는 손. 신호가 오면 고르지 않은 것으로 끝난다. */
  let choose: (p: Picked | undefined) => void = () => {}
  const marks: string[][] = []
  const driver: Driver = {
    run: async () => ({ receipt: {} }),
    control: async () => {},
    input: () => {},
    measure: () => Promise.reject(new Error('재지 않는다')),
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
  const { id } = agents.create({ name: '조사' })
  await agents.act(agents.start(id).id, { open: 'https://a.example/' })
  fake.events.state(`${id}-p1`, { url: 'https://a.example/', loading: false })
  return { fake, browser, agents, picker, marks, id, page: `${id}-p1`, choose: (p?: Picked) => choose(p) }
}

/** 내 탭에 붙는 CDP. 검사를 켜면 바로 Esc를 누른 것으로 친다. */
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

test('내 탭은 고르는 동안만 붙고, 끝나면 뗀다', async () => {
  const { fake, browser, picker } = await rig()
  browser.openMine('https://me.example/')
  fake.calls.length = 0
  fake.inspected = escape()
  expect(await picker.pick('me-p1', live())).toBeUndefined()
  // 누름은 검사를 켜기 전부터 끈 다음까지 막는다.
  expect(fake.calls).toEqual(['hold me-p1', 'focus me-p1', 'inspect me-p1', 'inspect done me-p1', 'release me-p1'])
  // 복사하려고 고를 때만 키를 막는다.
  fake.calls.length = 0
  await picker.pick('me-p1', live(), true)
  expect(fake.calls[0]).toBe('hold me-p1 keys')
  // 붙은 뒤 실패해도 뗀다.
  fake.calls.length = 0
  fake.inspected = { send: () => Promise.reject(new Error('깨짐')), on: () => () => {} }
  await expect(picker.pick('me-p1', live())).rejects.toThrow('깨짐')
  expect(fake.calls.slice(-2)).toEqual(['inspect done me-p1', 'release me-p1'])
})

test('가져온 공간에서 고르면 그림까지 주고, iframe이면 그 주소도 준다', async () => {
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

test('비밀 값이 글자로 보이는 자리는 찍지 않는다', async () => {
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

test('에이전트나 원격이 조작하는 공간에서는 고르지 못한다', async () => {
  const { agents, picker, id, page } = await rig()
  await expect(picker.pick(page, live())).rejects.toThrow(code('page_closed'))
  await agents.take(id, true)
  await expect(picker.pick(page, live())).rejects.toThrow(code('page_closed'))
  await expect(picker.pick('me-p9', live())).rejects.toThrow(code('page_closed'))
})

test('앞의 고르기가 멈춰 끝나지 않아도 다음 고르기는 시작한다', async () => {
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

test('고르는 중에 폰이 가져가거나 공간이 끝나거나 다시 고르면 앞의 고르기가 끝난다', async () => {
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

test('붙여 둔 번호는 그림을 찍기 전에 지우고, 고르는 중에 온 번호는 다 고른 뒤에 붙인다', async () => {
  const { agents, fake, picker, marks, id, page, choose } = await rig()
  await agents.take(id)
  const mark = (label: string) => ({ label, selector: '#b' })
  // 붙인 적이 없으면 지울 것도 없다.
  await picker.mark(page, [])
  expect(marks).toEqual([])
  await picker.mark(page, [mark('1')])
  const shot = fake.host.shot
  fake.host.shot = async (...a) => {
    marks.push(['찍음'])
    return shot(...a)
  }
  const one = picker.pick(page, live())
  await soon()
  const later = picker.mark(page, [mark('1'), mark('2')])
  await soon()
  choose(PICKED)
  await one
  await later
  expect(marks).toEqual([['1'], [], ['찍음'], ['1', '2']])
})

test('기다리는 번호가 있어도 다시 고르면 앞의 고르기가 바로 끝난다', async () => {
  const { agents, picker, id, page, choose } = await rig()
  await agents.take(id)
  const one = picker.pick(page, live())
  await soon()
  const later = picker.mark(page, [])
  const two = picker.pick(page, live())
  expect(await Promise.race([one.then(() => '끝'), new Promise((r) => setTimeout(r, 500, '멈춤'))])).toBe('끝')
  await later
  await soon()
  choose(PICKED)
  expect(await two).toMatchObject({ selector: '#b' })
})

test('바깥 요소로 옮기면 그림 없이 주고, 고를 수 없는 페이지는 거절한다', async () => {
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
