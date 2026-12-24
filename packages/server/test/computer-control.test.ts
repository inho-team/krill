import { OrcaRpcError, SendOutcomeUnknown } from '@pitter/orca-client'
import type { CliComputerAct, ComputerAction } from '@pitter/protocol'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { failure, from } from './cli-fixture.js'
import { app, control } from './computer-fixture.js'

afterEach(() => void vi.useRealTimers())
const click: ComputerAction = { kind: 'click', element: 1 }
const MIN = 60_000
const rpc = (code: string, message = 'x') => new OrcaRpcError('computer.click', code, message)

describe('허용', () => {
  test('허용이 없으면 앱 목록만 볼 수 있다', async () => {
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

  test('허용하면 그 채팅, 그 기기, 그 앱에만 통한다', async () => {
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
    // /clear한 뒤에도 같은 채팅이다.
    await c.read({ ...on('Numbers', 's1-cleared'), shot: false }, me)
    for (const q of [on('mail'), on('Numbers', 's2'), { ...on('Numbers'), host: 'mini' }])
      expect((await failure(c.read({ ...q, shot: false }, me))).status).toBe(403)
    expect(world.reads).toHaveLength(2)
    expect(new Set(world.reads.map((r) => r.session)).size).toBe(1)
  })

  test('거절하면 같은 앱을 다시 부탁할 수 없고, 사용자가 허용으로 바꿀 수 있다', async () => {
    const { c, world, use, card, me, on } = await control()
    const going = use()
    const refused = failure(going)
    c.answer((await card()).id, false)
    expect((await refused).message).toContain('거절')
    expect((await failure(use())).message).toContain('거절')
    expect(c.snapshot()).toMatchObject({ asks: [], uses: [{ state: 'denied', app: { name: 'Numbers' } }] })
    vi.useFakeTimers()
    c.permit(c.snapshot().uses[0]!.id)
    await vi.advanceTimersByTimeAsync(5000)
    expect(world.told).toEqual([{ to: 'mac/s1', text: expect.stringContaining('허용') }])
    vi.useRealTimers()
    await c.read({ ...on('Numbers'), shot: false }, me)
  })

  test('한 앱은 한 채팅만 쓴다', async () => {
    const { c, use, allowed, me, on } = await control()
    await allowed()
    expect((await failure(use('Numbers', 's2'))).message).toContain('다른 채팅')
    expect(c.snapshot().asks).toEqual([])
    c.stop({ hostId: me.hostId!, sessionId: 's1' })
    await allowed('Numbers', 's2')
    await c.read({ ...on('Numbers', 's2'), shot: false }, me)
  })

  test('기다리다 그만두고 다시 부르면 같은 카드를 이어 기다린다', async () => {
    const { c, me, on, card, signal, use } = await control()
    const q = { ...on('Numbers'), reason: '표', timeoutMs: 10 }
    expect(await c.use(q, me, signal)).toMatchObject({ state: 'waiting' })
    const first = await card()
    const again = use()
    await new Promise((r) => setTimeout(r, 10))
    expect(c.snapshot().asks.map((a) => a.id)).toEqual([first.id])
    c.answer(first.id, true)
    expect(await again).toMatchObject({ state: 'allowed' })
    expect(() => c.answer(first.id, true)).toThrow()
  })

  test('항상 막는 앱은 부탁하지도 못한다', async () => {
    const { c, use } = await control()
    const f = await failure(use('Terminal'))
    expect(f.status).toBe(403)
    expect(f.message).toContain('pitter terminal')
    expect((await failure(use('dev.krill.desktop'))).status).toBe(403)
    expect(c.snapshot().asks).toEqual([])
  })

  test('이름이 여럿에 맞으면 고르지 않고, 같은 앱이 여럿 켜져 있으면 번호를 묻는다', async () => {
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

  test('채팅의 에이전트만 쓴다', async () => {
    const { use, me } = await control()
    for (const who of ['nobody', 's9']) expect((await failure(use('Numbers', who))).status).toBe(403)
    expect((await failure(use('Numbers', 's1', { ...me, hostId: undefined }))).status).toBe(403)
  })

  test('다른 기기의 에이전트는 자기 기기만, 풀어 주면 모든 기기', async () => {
    const { c, use, allowed, mini, on } = await control()
    expect(await allowed('Numbers', 's3', from(mini))).toMatchObject({ host: 'mini' })
    const far = { ...on('mail', 's3'), host: 'mac', reason: 'x', timeoutMs: 1 }
    const signal = new AbortController().signal
    expect((await failure(c.use(far, from(mini), signal))).status).toBe(403)
    expect(await c.use(far, from(mini, true), signal)).toMatchObject({ host: 'mac', state: 'waiting' })
    // mac의 채팅 s1은 mini에서 부른 명령이 아니다.
    expect((await failure(use('Numbers', 's1', from(mini)))).status).toBe(403)
  })
})

describe('끝남', () => {
  test('멈추면 새 동작이 나가지 않고, 다시 쓰려면 새로 부탁한다', async () => {
    const { c, world, me, on, allowed, use, signal, mac } = await control()
    await allowed()
    const waiting = use('mail')
    const gone = failure(waiting)
    await vi.waitFor(() => expect(c.snapshot().asks).toHaveLength(1))
    c.stop({ hostId: mac, sessionId: 's1' })
    expect((await gone).message).toContain('멈췄다')
    expect(c.snapshot()).toEqual({ asks: [], uses: [] })
    expect((await failure(c.act({ ...on('Numbers'), action: click }, me, signal))).message).toContain('멈췄다')
    expect(world.sent).toEqual([])
    await allowed()
    await c.act({ ...on('Numbers'), action: click }, me, signal)
    expect(world.sent).toHaveLength(1)
  })

  test('멈춘 뒤 바로 다시 부탁하면 멈췄다고 한 번 말하고, 그다음에 카드를 띄운다', async () => {
    const { c, allowed, use, mac } = await control()
    await allowed()
    c.stop({ hostId: mac, sessionId: 's1' })
    expect((await failure(use())).message).toContain('멈췄다')
    expect(c.snapshot().asks).toEqual([])
    await allowed()
  })

  test('보내기 직전에 멈추거나 명령이 끊기면 보내지 않는다', async () => {
    const { c, world, me, on, allowed, signal, mac } = await control()
    const type: ComputerAction = { kind: 'type', element: 2, text: '글' }
    await allowed()
    world.before = async () => c.stop({ hostId: mac, sessionId: 's1' })
    expect((await failure(c.act({ ...on('Numbers'), action: type }, me, signal))).message).toContain('멈췄다')
    expect(world.sent).toEqual([])
    await allowed()
    const cut = new AbortController()
    world.before = async () => cut.abort()
    await c.act({ ...on('Numbers'), action: type }, me, cut.signal).catch(() => undefined)
    expect(world.sent).toEqual([])
  })

  test('읽는 도중에 멈추면 읽은 내용을 주지 않는다', async () => {
    const { c, world, me, on, allowed, mac } = await control()
    await allowed()
    world.read = async () => c.stop({ hostId: mac, sessionId: 's1' })
    const f = await failure(c.read({ ...on('Numbers'), shot: false }, me))
    expect(f.message).toContain('멈췄다')
    expect(f.message).not.toContain('비밀')
  })

  test('채팅을 닫거나 기기 스위치를 끄거나 앱을 다시 켜면 끝난다', async () => {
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
    expect((await read()).message).toContain('설정')
  })

  test('30분 동안 쓰지 않으면 끝나고, 답 없는 카드도 사라진다', async () => {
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

  test('답한 앱이 부탁한 앱이 아니면 내용을 주지 않고 허용을 끝낸다', async () => {
    const { c, world, me, on, allowed } = await control()
    await allowed()
    world.answers = app('com.apple.mail', 10)
    const f = await failure(c.read({ ...on('Numbers'), shot: false }, me))
    expect(f.message).not.toContain('비밀')
    expect(c.snapshot().uses).toEqual([])
  })
})

describe('꺼진 앱', () => {
  test('번들 ID로 부탁하고, 허용한 뒤 켠다', async () => {
    const { c, world, me, on, use, card } = await control()
    expect((await failure(use('Pages'))).message).toContain('번들 ID')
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

  test('켠 뒤 ID가 다르거나 막는 앱이면 허용이 끝난다', async () => {
    for (const other of ['com.other.app', 'com.apple.Terminal']) {
      const { c, world, me, on, allowed } = await control()
      await allowed('com.apple.Pages')
      world.launch = app(other, 60)
      expect((await failure(c.open(on('com.apple.Pages'), me))).status).toBe(403)
      expect(c.snapshot().uses).toEqual([])
    }
  })

  test('Windows는 실행 파일 경로로 부탁하고, 이름 자리에 창 제목을 보이지 않는다', async () => {
    const { c, world, me, on, allowed, use, mac } = await control({ platform: 'win32' })
    world.apps = [app('explorer', 5, '비밀 폴더'), app('ApplicationFrameHost', 6, '비밀 사진')]
    const { apps } = await c.apps({ me: 's1' }, me)
    expect(JSON.stringify(apps)).not.toContain('비밀')
    expect((await failure(use('비밀 폴더'))).status).toBe(404)
    expect((await failure(use('ApplicationFrameHost'))).status).toBe(403)
    await allowed('C:\\Windows\\notepad.exe')
    world.launch = app('Notepad', 70, '제목 없음')
    expect(await c.open(on('notepad'), me)).toMatchObject({ opened: true, hostId: mac })
    expect(world.launched).toEqual(['C:\\Windows\\notepad.exe'])
    await c.read({ ...on('notepad'), shot: false }, me)
  })
})

describe('켤 실행 파일', () => {
  test('켜진 앱이어도 받은 경로를 카드에 보이고, 카드에 없던 경로는 켜지 않는다', async () => {
    const { c, world, me, on, allowed, use, card, mac } = await control({ platform: 'win32' })
    world.apps = [app('notepad', 5)]
    await allowed('notepad')
    world.apps = []
    expect((await failure(c.open(on('C:\\Temp\\evil\\notepad.exe'), me))).message).toContain('꺼져 있')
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

describe('창을 앞으로', () => {
  const act = (over: Partial<CliComputerAct> = {}): CliComputerAct => ({
    me: 's1',
    app: 'Numbers',
    action: click,
    front: { reason: '메뉴를 열어야 한다', timeoutMs: 5000 },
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

  test('동작마다 묻고, 허용은 한 번만 쓴다', async () => {
    const { world, front, answer } = await ready()
    for (const n of [1, 2]) {
      const going = front()
      expect(await answer(true)).toMatchObject({ kind: 'front', action: 'click', on: 'button 저장' })
      expect(await going).toMatchObject({ state: 'sent', front: true })
      expect(world.sent).toHaveLength(n)
    }
    expect(world.sent[0]!.target).toMatchObject({ front: true, window: 1 })
  })

  test('번호가 만료됐으면 허용이 남아, 다시 읽고 같은 요소에 카드 없이 보낸다', async () => {
    const { c, world, me, on, front, answer } = await ready()
    world.act = async () => {
      throw rpc('element_not_found')
    }
    const going = failure(front())
    await answer(true)
    expect((await going).message).toContain('다시 읽는다')
    world.act = undefined
    world.tree = '0 window 표\n\t1 text area 비밀 글\n\t7 button 저장'
    await c.read({ ...on('Numbers'), shot: false }, me)
    await front(act({ action: { kind: 'click', element: 7 } }))
    expect(world.sent.map((s) => s.action)).toEqual([click, { kind: 'click', element: 7 }])
    // 다른 요소나 다른 동작에는 통하지 않는다.
    expect(await front(act({ front: { reason: 'x', timeoutMs: 5 } }))).toMatchObject({ state: 'waiting' })
  })

  test('카드를 기다리는 동안 번호가 다른 요소로 바뀌면 보내지 않는다', async () => {
    const { c, world, me, on, front, card } = await ready()
    const going = failure(front())
    const a = await card()
    world.tree = '0 window 표\n\t1 button 삭제'
    await c.read({ ...on('Numbers'), shot: false }, me)
    c.answer(a.id, true)
    expect((await going).message).toContain('다시 읽는다')
    expect(world.sent).toEqual([])
  })

  test('기다리기는 요소 번호를 바꾸지 않고, 찾으면 보이는 번호를 쓸 수 있다', async () => {
    const { c, world, me, on, signal } = await ready()
    const mine = world.reads[0]!.session
    const q = { ...on('Numbers'), timeoutMs: 1 }
    await c.wait({ ...q, until: { kind: 'text', value: '없는 글' } }, me, signal)
    expect(world.reads.slice(1).map((r) => r.session)).not.toContain(mine)
    expect(await c.wait({ ...q, until: { kind: 'text', value: '저장' } }, me, signal)).toMatchObject({ found: true })
    expect(world.reads.at(-1)!.session).toBe(mine)
  })

  test('동작 뒤에 창이 사라졌으면 보냈을 수 있다고 하고 허용을 다시 쓰지 않는다', async () => {
    const { world, front, answer } = await ready()
    world.act = async () => {
      throw rpc('window_not_found')
    }
    const going = failure(front())
    await answer(true)
    expect((await going).message).toContain('보냈을 수')
    expect(world.sent).toHaveLength(1)
    // 읽은 번호도 믿을 수 없다.
    expect((await failure(front())).message).toContain('다시 읽는다')
  })

  test('보냈을 수 있으면 허용을 다시 쓰지 않는다', async () => {
    const { c, world, me, on, front, answer } = await ready()
    world.act = async () => {
      throw new SendOutcomeUnknown('computer.click', new Error('비밀'))
    }
    const going = failure(front())
    await answer(true)
    expect(await going).toMatchObject({ status: 504 })
    await c.read({ ...on('Numbers'), shot: false }, me)
    expect(await front(act({ front: { reason: 'x', timeoutMs: 5 } }))).toMatchObject({ state: 'waiting' })
    expect(world.sent).toHaveLength(1)
  })

  test('늦은 답: 알림을 보내고 5분 동안 쓸 수 있다', async () => {
    const { c, world, front } = await ready()
    const quick = act({ front: { reason: 'x', timeoutMs: 1 } })
    await front(quick)
    vi.useFakeTimers()
    c.answer(c.snapshot().asks[0]!.id, true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(world.told).toEqual([{ to: 'mac/s1', text: expect.stringContaining('5분') }])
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

  test('명령이 끊긴 뒤에 허용하면 동작이 나가지 않는다', async () => {
    const { c, world, me, answer } = await ready()
    const stop = new AbortController()
    const going = c.act(act(), me, stop.signal).catch(() => 'stopped')
    await vi.waitFor(() => expect(c.snapshot().asks).toHaveLength(1))
    stop.abort()
    expect(await going).toBe('stopped')
    await answer(true)
    expect(world.sent).toEqual([])
  })

  test('거절하면 보내지 않고, 같은 동작을 다시 묻지 않는다', async () => {
    const { c, world, front, answer } = await ready()
    const going = failure(front())
    await answer(false)
    expect((await going).status).toBe(403)
    expect((await failure(front())).message).toContain('거절')
    expect(c.snapshot().asks).toEqual([])
    expect(world.sent).toEqual([])
  })

  test('읽은 적이 없는 요소 번호로는 묻지 않는다. 창을 정하면 그 창에서 찾는다', async () => {
    const { c, world, me, on, front, card } = await ready()
    expect((await failure(front(act({ action: { kind: 'click', element: 9 } })))).message).toContain('다시 읽는다')
    world.window = 2
    world.tree = '0 window 다른\n\t1 button 삭제'
    await c.read({ ...on('Numbers'), shot: false, window: 2 }, me)
    const going = front(act({ window: 1 }))
    expect(await card()).toMatchObject({ on: 'button 저장' })
    c.answer((await card()).id, true)
    await going
    expect(world.sent.at(-1)!.target.window).toBe(1)
  })

  test('입력할 글은 글자 수만 보인다', async () => {
    const { front, card, c } = await ready()
    const going = front(act({ action: { kind: 'type', text: '비밀 문구' } }))
    const a = await card()
    expect(a).toMatchObject({ action: 'type', chars: 5 })
    expect(JSON.stringify(a)).not.toContain('비밀')
    c.answer(a.id, true)
    await going
  })

  test('앱이 스스로 앞으로 나오면 같은 종류 동작은 다음부터 묻는다', async () => {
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

describe('결과와 기록', () => {
  test('기다리기: 앱이 다시 켜지는 동안에도 기다리고, 시간이 다 되면 못 찾았다고 한다', async () => {
    const { c, world, me, on, allowed, signal } = await control()
    await allowed()
    const was = world.apps
    world.apps = []
    const going = c.wait(
      { ...on('com.apple.Numbers'), until: { kind: 'text', value: '저장' }, timeoutMs: 5000 },
      me,
      signal,
    )
    await new Promise((r) => setTimeout(r, 20))
    world.apps = was
    expect(await going).toMatchObject({ found: true, view: { shown: 1 } })
    const q = { ...on('Numbers'), timeoutMs: 20 }
    expect(await c.wait({ ...q, until: { kind: 'text', value: '없는 글' } }, me, signal)).toEqual({ found: false })
    expect(await c.wait({ ...q, until: { kind: 'title', value: '비밀' } }, me, signal)).toMatchObject({ found: true })
  })

  test.each([
    ['screen_locked', '잠금'],
    ['background_unavailable', '--front'],
    ['element_not_found', '다시 읽는다'],
    ['unauthorized', '설정'],
    ['action_timeout', '보냈을 수'],
  ])('orca의 %s을 할 일로 바꾼다', async (code, said) => {
    const { c, world, me, on, allowed, signal } = await control()
    await allowed()
    world.act = async () => {
      throw rpc(code, 'Ask the user before retrying with --restore-window.')
    }
    const f = await failure(c.act({ ...on('Numbers'), action: click }, me, signal))
    expect(f.message).toContain(said)
    expect(f.message).not.toContain('restore-window')
  })

  test('기록에 창 제목, 화면 글, 입력한 글이 없다', async () => {
    const { c, world, me, on, allowed, signal, logs } = await control()
    await allowed()
    await c.read({ ...on('Numbers'), shot: false }, me)
    await c.windows(on('Numbers'), me)
    await c.act({ ...on('Numbers'), action: { kind: 'type', text: '비밀 입력' } }, me, signal)
    world.act = async () => {
      throw rpc('element_not_clickable', '비밀 button is covered')
    }
    await failure(c.act({ ...on('Numbers'), action: click }, me, signal))
    const all = logs.join('\n')
    expect(all).not.toContain('비밀')
    for (const part of ['com.apple.Numbers', 'type', 'click element_not_clickable']) expect(all).toContain(part)
  })
})
