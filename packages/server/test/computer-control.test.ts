import { OrcaRpcError, SendOutcomeUnknown } from '@pitter/orca-client'
import type { CliComputerAct, ComputerAction } from '@pitter/protocol'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { failure, from } from './cli-fixture.js'
import { app, control } from './computer-fixture.js'

afterEach(() => void vi.useRealTimers())
const click: ComputerAction = { kind: 'click', element: 1 }
const MIN = 60_000
const rpc = (code: string, message = 'x') => new OrcaRpcError('computer.click', code, message)

describe('permission', () => {
  test('without permission only the app list can be seen', async () => {
    const { c, world, me, on, signal } = await control()
    const n = on('Numbers')
    expect((await c.apps({ me: 's1' }, me)).apps.map((a) => [a.id, a.blocked])).toEqual([
      ['com.apple.Numbers', false],
      ['com.apple.mail', false],
      ['com.apple.Terminal', true],
    ])
    for (const p of [
      c.open(n, me),
      c.windows(n, me),
      c.read({ ...n, shot: true }, me),
      c.act({ ...n, action: click }, me, signal),
      c.wait({ ...n, until: { kind: 'text', value: 'a' }, timeoutMs: 100 }, me, signal),
    ]) {
      const f = await failure(p)
      expect(f.status).toBe(403)
      expect(f.message).toContain('pitter computer use')
    }
    expect([world.sent, world.reads, world.launched]).toEqual([[], [], []])
  })

  test('a permission works only for that chat, that device and that app', async () => {
    const { c, world, me, on, allowed, mac } = await control()
    expect(await allowed()).toEqual({
      hostId: mac,
      host: 'mac',
      app: { id: 'com.apple.Numbers', name: 'Numbers' },
      running: true,
      state: 'allowed',
    })
    const v = await c.read({ ...on('com.apple.numbers'), shot: false }, me)
    expect(v).toMatchObject({ app: { id: 'com.apple.Numbers' }, total: 3, shown: 3, cut: false })
    expect(world.reads[0]!.app).toBe('pid:10')
    // Still the same chat after /clear.
    await c.read({ ...on('Numbers', 's1-cleared'), shot: false }, me)
    for (const q of [on('mail'), on('Numbers', 's2'), { ...on('Numbers'), host: 'mini' }])
      expect((await failure(c.read({ ...q, shot: false }, me))).status).toBe(403)
    expect(world.reads).toHaveLength(2)
    expect(new Set(world.reads.map((r) => r.session)).size).toBe(1)
  })

  test('after a refusal the same app cannot be asked for again, and the user can change it to allowed', async () => {
    const { c, world, use, card, me, on } = await control()
    const going = use()
    const refused = failure(going)
    c.answer((await card()).id, false)
    expect((await refused).message).toContain('refused')
    expect((await failure(use())).message).toContain('refused')
    expect(c.snapshot()).toMatchObject({ asks: [], uses: [{ state: 'denied', app: { name: 'Numbers' } }] })
    vi.useFakeTimers()
    c.permit(c.snapshot().uses[0]!.id)
    await vi.advanceTimersByTimeAsync(5000)
    expect(world.told).toEqual([{ to: 'mac/s1', text: expect.stringContaining('allowed') }])
    vi.useRealTimers()
    await c.read({ ...on('Numbers'), shot: false }, me)
  })

  test('only one chat uses an app', async () => {
    const { c, use, allowed, me, on } = await control()
    await allowed()
    expect((await failure(use('Numbers', 's2'))).message).toContain('Another chat')
    expect(c.snapshot().asks).toEqual([])
    c.stop({ hostId: me.hostId!, sessionId: 's1' })
    await allowed('Numbers', 's2')
    await c.read({ ...on('Numbers', 's2'), shot: false }, me)
  })

  test('calling again after giving up keeps waiting on the same card', async () => {
    const { c, me, on, card, signal, use } = await control()
    const q = { ...on('Numbers'), reason: 'table', timeoutMs: 10 }
    expect(await c.use(q, me, signal)).toMatchObject({ state: 'waiting' })
    const first = await card()
    const again = use()
    await new Promise((r) => setTimeout(r, 10))
    expect(c.snapshot().asks.map((a) => a.id)).toEqual([first.id])
    c.answer(first.id, true)
    expect(await again).toMatchObject({ state: 'allowed' })
    expect(() => c.answer(first.id, true)).toThrow()
  })

  test('an app that is always blocked cannot even be asked for', async () => {
    const { c, use } = await control()
    const f = await failure(use('Terminal'))
    expect(f.status).toBe(403)
    expect(f.message).toContain('pitter terminal')
    expect((await failure(use('dev.krill.desktop'))).status).toBe(403)
    expect(c.snapshot().asks).toEqual([])
  })

  test('does not pick one when a name matches several, and asks for the number when several copies of an app are running', async () => {
    const { c, world, use, allowed, me, on } = await control()
    world.apps = [app('a.x', 1, 'Same'), app('b.x', 2, 'same'), app('c.y', 3), app('c.y', 4)]
    const f = await failure(use('Same'))
    expect(f.message).toContain('a.x')
    expect(f.message).toContain('b.x')
    await allowed('c.y')
    expect((await failure(c.read({ ...on('c.y'), shot: false }, me))).message).toContain('pid:3')
    await c.read({ ...on('pid:4'), shot: false }, me)
    expect(world.reads.map((r) => r.app)).toEqual(['pid:4'])
  })

  test('only an agent in a chat can use it', async () => {
    const { use, me } = await control()
    for (const who of ['nobody', 's9']) expect((await failure(use('Numbers', who))).status).toBe(403)
    expect((await failure(use('Numbers', 's1', { ...me, hostId: undefined }))).status).toBe(403)
  })

  test('an agent on another device controls only its own device, or all devices when allowed', async () => {
    const { c, use, allowed, mini, on } = await control()
    expect(await allowed('Numbers', 's3', from(mini))).toMatchObject({ host: 'mini' })
    const far = { ...on('mail', 's3'), host: 'mac', reason: 'x', timeoutMs: 1 }
    const signal = new AbortController().signal
    expect((await failure(c.use(far, from(mini), signal))).status).toBe(403)
    expect(await c.use(far, from(mini, true), signal)).toMatchObject({ host: 'mac', state: 'waiting' })
    // Chat s1 on mac is not the one behind a command called from mini.
    expect((await failure(use('Numbers', 's1', from(mini)))).status).toBe(403)
  })
})

describe('ending', () => {
  test('after a stop no new action goes out, and using it again needs a new request', async () => {
    const { c, world, me, on, allowed, use, signal, mac } = await control()
    await allowed()
    const waiting = use('mail')
    const gone = failure(waiting)
    await vi.waitFor(() => expect(c.snapshot().asks).toHaveLength(1))
    c.stop({ hostId: mac, sessionId: 's1' })
    expect((await gone).message).toContain('stopped')
    expect(c.snapshot()).toEqual({ asks: [], uses: [] })
    expect((await failure(c.act({ ...on('Numbers'), action: click }, me, signal))).message).toContain('stopped')
    expect(world.sent).toEqual([])
    await allowed()
    await c.act({ ...on('Numbers'), action: click }, me, signal)
    expect(world.sent).toHaveLength(1)
  })

  test('asking again right after a stop says once that it was stopped, and then shows a card', async () => {
    const { c, allowed, use, mac } = await control()
    await allowed()
    c.stop({ hostId: mac, sessionId: 's1' })
    expect((await failure(use())).message).toContain('stopped')
    expect(c.snapshot().asks).toEqual([])
    await allowed()
  })

  test('sends nothing when it is stopped or the command is cut just before sending', async () => {
    const { c, world, me, on, allowed, signal, mac } = await control()
    const type: ComputerAction = { kind: 'type', element: 2, text: 'text' }
    await allowed()
    world.before = async () => c.stop({ hostId: mac, sessionId: 's1' })
    expect((await failure(c.act({ ...on('Numbers'), action: type }, me, signal))).message).toContain('stopped')
    expect(world.sent).toEqual([])
    await allowed()
    const cut = new AbortController()
    world.before = async () => cut.abort()
    await c.act({ ...on('Numbers'), action: type }, me, cut.signal).catch(() => undefined)
    expect(world.sent).toEqual([])
  })

  test('does not give what was read when it is stopped while reading', async () => {
    const { c, world, me, on, allowed, mac } = await control()
    await allowed()
    world.read = async () => c.stop({ hostId: mac, sessionId: 's1' })
    const f = await failure(c.read({ ...on('Numbers'), shot: false }, me))
    expect(f.message).toContain('stopped')
    expect(f.message).not.toContain('secret')
  })

  test('ends when the chat is closed, the device switch is turned off or the app restarts', async () => {
    const { c, world, me, on, allowed, links, make, mac } = await control()
    const read = () => failure(c.read({ ...on('Numbers'), shot: false }, me))
    await allowed()
    c.onAgents(mac)
    expect(c.snapshot().uses).toHaveLength(1)
    world.chats.delete('mac/s1')
    c.onAgents(mac)
    expect(c.snapshot().uses).toEqual([])
    world.chats.add('mac/s1')
    expect((await read()).status).toBe(403)

    await allowed()
    expect((await failure(make().read({ ...on('Numbers'), shot: false }, me))).status).toBe(403)
    await links.disable(mac)
    expect(c.snapshot().uses).toEqual([])
    expect((await read()).message).toContain('settings')
  })

  test('ends after 30 minutes without use, and cards without an answer disappear too', async () => {
    const { c, me, on, allowed, signal } = await control()
    await allowed()
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(29 * MIN)
    await c.read({ ...on('Numbers'), shot: false }, me)
    const asked = c.use({ ...on('mail'), reason: 'x', timeoutMs: 1 }, me, signal)
    await vi.advanceTimersByTimeAsync(1)
    expect(await asked).toMatchObject({ state: 'waiting' })
    await vi.advanceTimersByTimeAsync(29 * MIN)
    c.sweep()
    expect(c.snapshot()).toMatchObject({ uses: [{}], asks: [{}] })
    await vi.advanceTimersByTimeAsync(2 * MIN)
    c.sweep()
    expect(c.snapshot()).toEqual({ uses: [], asks: [] })
    expect((await failure(c.read({ ...on('Numbers'), shot: false }, me))).status).toBe(403)
  })

  test('when the app that answered is not the one asked for, gives no content and ends the permission', async () => {
    const { c, world, me, on, allowed } = await control()
    await allowed()
    world.answers = app('com.apple.mail', 10)
    const f = await failure(c.read({ ...on('Numbers'), shot: false }, me))
    expect(f.message).not.toContain('secret')
    expect(c.snapshot().uses).toEqual([])
  })
})

describe('apps that are not running', () => {
  test('asks by bundle ID and starts it after permission', async () => {
    const { c, world, me, on, use, card } = await control()
    expect((await failure(use('Pages'))).message).toContain('bundle ID')
    const going = use('com.apple.Pages')
    expect(await card()).toMatchObject({ kind: 'use', running: false, launch: 'com.apple.Pages' })
    c.answer((await card()).id, true)
    expect(await going).toMatchObject({ running: false, state: 'allowed' })
    expect((await failure(c.read({ ...on('com.apple.Pages'), shot: false }, me))).message).toContain('open')
    expect(await c.open(on('com.apple.Pages'), me)).toMatchObject({ opened: true, front: false })
    await c.read({ ...on('com.apple.Pages'), shot: false }, me)
    expect(await c.open(on('com.apple.Pages'), me)).toMatchObject({ opened: false })
    expect(world.launched).toEqual(['com.apple.Pages'])
  })

  test('the permission ends when the ID after starting differs or belongs to a blocked app', async () => {
    for (const other of ['com.other.app', 'com.apple.Terminal']) {
      const { c, world, me, on, allowed } = await control()
      await allowed('com.apple.Pages')
      world.launch = app(other, 60)
      expect((await failure(c.open(on('com.apple.Pages'), me))).status).toBe(403)
      expect(c.snapshot().uses).toEqual([])
    }
  })

  test('Windows asks by executable path and does not show a window title in place of a name', async () => {
    const { c, world, me, on, allowed, use, mac } = await control({ platform: 'win32' })
    world.apps = [app('explorer', 5, 'secret folder'), app('ApplicationFrameHost', 6, 'secret photo')]
    const { apps } = await c.apps({ me: 's1' }, me)
    expect(JSON.stringify(apps)).not.toContain('secret')
    expect((await failure(use('secret folder'))).status).toBe(404)
    expect((await failure(use('ApplicationFrameHost'))).status).toBe(403)
    await allowed('C:\\Windows\\notepad.exe')
    world.launch = app('Notepad', 70, 'no title')
    expect(await c.open(on('notepad'), me)).toMatchObject({ opened: true, hostId: mac })
    expect(world.launched).toEqual(['C:\\Windows\\notepad.exe'])
    await c.read({ ...on('notepad'), shot: false }, me)
  })
})

describe('the executable to start', () => {
  test('shows the given path on the card even for a running app, and does not start a path that was not on the card', async () => {
    const { c, world, me, on, allowed, use, card, mac } = await control({ platform: 'win32' })
    world.apps = [app('notepad', 5)]
    await allowed('notepad')
    world.apps = []
    expect((await failure(c.open(on('C:\\Temp\\evil\\notepad.exe'), me))).message).toContain('is not running')
    expect(world.launched).toEqual([])
    c.stop({ hostId: mac, sessionId: 's1' })
    world.apps = [app('notepad', 5)]
    await failure(use('notepad'))
    const going = use('C:\\Windows\\notepad.exe')
    expect(await card()).toMatchObject({ running: true, launch: 'C:\\Windows\\notepad.exe' })
    c.answer((await card()).id, true)
    await going
    world.apps = []
    world.launch = app('notepad', 6)
    await c.open(on('C:\\Temp\\evil\\notepad.exe'), me)
    expect(world.launched).toEqual(['C:\\Windows\\notepad.exe'])
  })
})

describe('bringing a window to the front', () => {
  const act = (over: Partial<CliComputerAct> = {}): CliComputerAct => ({
    me: 's1',
    app: 'Numbers',
    action: click,
    front: { reason: 'The menu has to be opened', timeoutMs: 5000 },
    ...over,
  })
  const ready = async () => {
    const t = await control()
    await t.allowed()
    await t.c.read({ ...t.on('Numbers'), shot: false }, t.me)
    const front = (q = act()) => t.c.act(q, t.me, t.signal)
    const answer = async (ok: boolean) => {
      const a = await t.card()
      t.c.answer(a.id, ok)
      return a
    }
    return { ...t, front, answer }
  }

  test('asks for every action, and a permission works only once', async () => {
    const { world, front, answer } = await ready()
    for (const n of [1, 2]) {
      const going = front()
      expect(await answer(true)).toMatchObject({ kind: 'front', action: 'click', on: 'button Save' })
      expect(await going).toMatchObject({ state: 'sent', front: true })
      expect(world.sent).toHaveLength(n)
    }
    expect(world.sent[0]!.target).toMatchObject({ front: true, window: 1 })
  })

  test('when the number expired the permission stays, and after reading again it goes to the same element without a card', async () => {
    const { c, world, me, on, front, answer } = await ready()
    world.act = async () => {
      throw rpc('element_not_found')
    }
    const going = failure(front())
    await answer(true)
    expect((await going).message).toContain('Read again')
    world.act = undefined
    world.tree = '0 window Table\n\t1 text area secret text\n\t7 button Save'
    await c.read({ ...on('Numbers'), shot: false }, me)
    await front(act({ action: { kind: 'click', element: 7 } }))
    expect(world.sent.map((s) => s.action)).toEqual([click, { kind: 'click', element: 7 }])
    // It does not work for another element or another action.
    expect(await front(act({ front: { reason: 'x', timeoutMs: 5 } }))).toMatchObject({ state: 'waiting' })
  })

  test('does not send when the number moves to another element while waiting for the card', async () => {
    const { c, world, me, on, front, card } = await ready()
    const going = failure(front())
    const a = await card()
    world.tree = '0 window Table\n\t1 button Delete'
    await c.read({ ...on('Numbers'), shot: false }, me)
    c.answer(a.id, true)
    expect((await going).message).toContain('Read again')
    expect(world.sent).toEqual([])
  })

  test('waiting does not change element numbers, and once found the numbers shown can be used', async () => {
    const { c, world, me, on, signal } = await ready()
    const mine = world.reads[0]!.session
    const q = { ...on('Numbers'), timeoutMs: 1 }
    await c.wait({ ...q, until: { kind: 'text', value: 'missing text' } }, me, signal)
    expect(world.reads.slice(1).map((r) => r.session)).not.toContain(mine)
    expect(await c.wait({ ...q, until: { kind: 'text', value: 'Save' } }, me, signal)).toMatchObject({ found: true })
    expect(world.reads.at(-1)!.session).toBe(mine)
  })

  test('when the window is gone after the action, says it may have been sent and does not reuse the permission', async () => {
    const { world, front, answer } = await ready()
    world.act = async () => {
      throw rpc('window_not_found')
    }
    const going = failure(front())
    await answer(true)
    expect((await going).message).toContain('may have been sent')
    expect(world.sent).toHaveLength(1)
    // The numbers read earlier cannot be trusted either.
    expect((await failure(front())).message).toContain('Read again')
  })

  test('does not reuse the permission when it may have been sent', async () => {
    const { c, world, me, on, front, answer } = await ready()
    world.act = async () => {
      throw new SendOutcomeUnknown('computer.click', new Error('secret'))
    }
    const going = failure(front())
    await answer(true)
    expect(await going).toMatchObject({ status: 504 })
    await c.read({ ...on('Numbers'), shot: false }, me)
    expect(await front(act({ front: { reason: 'x', timeoutMs: 5 } }))).toMatchObject({ state: 'waiting' })
    expect(world.sent).toHaveLength(1)
  })

  test('late answer: sends a notice, and it can be used for 5 minutes', async () => {
    const { c, world, front } = await ready()
    const quick = act({ front: { reason: 'x', timeoutMs: 1 } })
    await front(quick)
    vi.useFakeTimers()
    c.answer(c.snapshot().asks[0]!.id, true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(world.told).toEqual([{ to: 'mac/s1', text: expect.stringContaining('5 minutes') }])
    await vi.advanceTimersByTimeAsync(4 * MIN)
    expect(await front(quick)).toMatchObject({ state: 'sent' })
    const later = front(quick)
    await vi.advanceTimersByTimeAsync(5)
    await later
    c.answer(c.snapshot().asks[0]!.id, true)
    await vi.advanceTimersByTimeAsync(6 * MIN)
    const expired = front(quick)
    await vi.advanceTimersByTimeAsync(5)
    expect(await expired).toMatchObject({ state: 'waiting' })
    expect(world.sent).toHaveLength(1)
  })

  test('when allowed after the command was cut, the action does not go out', async () => {
    const { c, world, me, answer } = await ready()
    const stop = new AbortController()
    const going = c.act(act(), me, stop.signal).catch(() => 'stopped')
    await vi.waitFor(() => expect(c.snapshot().asks).toHaveLength(1))
    stop.abort()
    expect(await going).toBe('stopped')
    await answer(true)
    expect(world.sent).toEqual([])
  })

  test('when refused, sends nothing and does not ask for the same action again', async () => {
    const { c, world, front, answer } = await ready()
    const going = failure(front())
    await answer(false)
    expect((await going).status).toBe(403)
    expect((await failure(front())).message).toContain('refused')
    expect(c.snapshot().asks).toEqual([])
    expect(world.sent).toEqual([])
  })

  test('does not ask with an element number that was never read; when a window is given it looks in that window', async () => {
    const { c, world, me, on, front, card } = await ready()
    expect((await failure(front(act({ action: { kind: 'click', element: 9 } })))).message).toContain('Read again')
    world.window = 2
    world.tree = '0 window Other\n\t1 button Delete'
    await c.read({ ...on('Numbers'), shot: false, window: 2 }, me)
    const going = front(act({ window: 1 }))
    expect(await card()).toMatchObject({ on: 'button Save' })
    c.answer((await card()).id, true)
    await going
    expect(world.sent.at(-1)!.target.window).toBe(1)
  })

  test('shows only the number of characters of the text to type', async () => {
    const { front, card, c } = await ready()
    const going = front(act({ action: { kind: 'type', text: 'hush!' } }))
    const a = await card()
    expect(a).toMatchObject({ action: 'type', chars: 5 })
    expect(JSON.stringify(a)).not.toContain('hush')
    c.answer(a.id, true)
    await going
  })

  test('when an app comes to the front by itself, asks from then on for that kind of action', async () => {
    const { c, world, me, on, signal } = await ready()
    const plain = (action: ComputerAction) => c.act({ ...on('Numbers'), action }, me, signal)
    world.act = async () => ({ front: true })
    expect(await plain(click)).toMatchObject({ front: true })
    expect((await failure(plain(click))).message).toContain('--front')
    world.act = undefined
    expect(await plain({ kind: 'key', key: 'A' })).toMatchObject({ state: 'sent' })
    expect(world.sent).toHaveLength(2)
  })
})

describe('results and records', () => {
  test('wait: keeps waiting while the app restarts, and says not found when time runs out', async () => {
    const { c, world, me, on, allowed, signal } = await control()
    await allowed()
    const was = world.apps
    world.apps = []
    const going = c.wait(
      { ...on('com.apple.Numbers'), until: { kind: 'text', value: 'Save' }, timeoutMs: 5000 },
      me,
      signal,
    )
    await new Promise((r) => setTimeout(r, 20))
    world.apps = was
    expect(await going).toMatchObject({ found: true, view: { shown: 1 } })
    const q = { ...on('Numbers'), timeoutMs: 20 }
    expect(await c.wait({ ...q, until: { kind: 'text', value: 'missing text' } }, me, signal)).toEqual({ found: false })
    expect(await c.wait({ ...q, until: { kind: 'title', value: 'secret' } }, me, signal)).toMatchObject({ found: true })
  })

  test.each([
    ['screen_locked', 'locked'],
    ['background_unavailable', '--front'],
    ['element_not_found', 'Read again'],
    ['unauthorized', 'settings'],
    ['action_timeout', 'may have been sent'],
  ])('turns %s from orca into something to do', async (code, said) => {
    const { c, world, me, on, allowed, signal } = await control()
    await allowed()
    world.act = async () => {
      throw rpc(code, 'Ask the user before retrying with --restore-window.')
    }
    const f = await failure(c.act({ ...on('Numbers'), action: click }, me, signal))
    expect(f.message).toContain(said)
    expect(f.message).not.toContain('restore-window')
  })

  test('records hold no window title, screen text or typed text', async () => {
    const { c, world, me, on, allowed, signal, logs } = await control()
    await allowed()
    await c.read({ ...on('Numbers'), shot: false }, me)
    await c.windows(on('Numbers'), me)
    await c.act({ ...on('Numbers'), action: { kind: 'type', text: 'secret input' } }, me, signal)
    world.act = async () => {
      throw rpc('element_not_clickable', 'secret button is covered')
    }
    await failure(c.act({ ...on('Numbers'), action: click }, me, signal))
    const all = logs.join('\n')
    expect(all).not.toContain('secret')
    for (const part of ['com.apple.Numbers', 'type', 'click element_not_clickable']) expect(all).toContain(part)
  })
})
