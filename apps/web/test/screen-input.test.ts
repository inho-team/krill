import { beforeEach, expect, test } from 'vitest'
import { ScreenKeys, ScreenPointer, SHORTCUTS } from '../src/screen/screen-input.js'
import type { ScreenInput } from '@pitter/protocol'

const base = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false }
const key = (code: string, extra: Partial<typeof base & { key: string }> = {}) => ({
  code,
  key: code,
  ...base,
  ...extra,
})

let sent: ScreenInput[]
const send = (i: ScreenInput) => void sent.push(i)
beforeEach(() => {
  sent = []
})

test('한글 입력 상태에서도 글자가 아니라 키 위치를 보낸다', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('KeyA', { key: 'ㅁ' }))
  keys.up(key('KeyA', { key: 'ㅁ' }))
  expect(sent).toEqual([
    { type: 'key', code: 'KeyA', down: true, mods: 0 },
    { type: 'key', code: 'KeyA', down: false, mods: 0 },
  ])
})

test('수정 키 비트를 합친다', () => {
  const keys = new ScreenKeys(send, true)
  keys.down(key('KeyC', { shiftKey: true, ctrlKey: true, altKey: true, metaKey: true }))
  expect(sent).toEqual([{ type: 'key', code: 'KeyC', down: true, mods: 15 }])
})

test('맥에서 Cmd를 떼면 그동안 뗀 줄 몰랐던 글자 키도 뗀다', () => {
  const keys = new ScreenKeys(send, true)
  keys.down(key('MetaLeft', { key: 'Meta', metaKey: true }))
  keys.down(key('KeyC', { metaKey: true }))
  keys.down(key('KeyV', { metaKey: true }))
  // 브라우저는 KeyC, KeyV의 keyup을 주지 않는다.
  keys.up(key('MetaLeft', { key: 'Meta' }))
  expect(sent.slice(3)).toEqual([
    { type: 'key', code: 'KeyC', down: false, mods: 0 },
    { type: 'key', code: 'KeyV', down: false, mods: 0 },
    { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
  ])
  // 이미 뗐으니 release는 다시 떼지 않지만 release 메시지는 보낸다.
  sent = []
  keys.release()
  expect(sent).toEqual([{ type: 'release' }])
})

test('맥이 아니면 Meta를 떼도 다른 키를 건드리지 않는다', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('KeyC'))
  keys.up(key('MetaLeft', { key: 'Meta' }))
  expect(sent).toHaveLength(2)
})

test('단축키 단추는 차례로 누르고 거꾸로 뗀다', () => {
  const keys = new ScreenKeys(send, true)
  keys.press(['MetaLeft', 'Tab'])
  expect(sent).toEqual([
    { type: 'key', code: 'MetaLeft', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: false, mods: 8 },
    { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
  ])
})

test('단축키 목록', () => {
  expect(SHORTCUTS).toEqual([
    { id: 'hangul', codes: ['ControlLeft', 'Space'] },
    { id: 'switchApp', codes: ['MetaLeft', 'Tab'] },
    { id: 'spotlight', codes: ['MetaLeft', 'Space'] },
    { id: 'missionControl', codes: ['ControlLeft', 'ArrowUp'] },
  ])
})

test('수정 키를 누른 채 단축키를 눌러도 상태가 어긋나지 않는다', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('ControlLeft', { key: 'Control', ctrlKey: true }))
  sent = []
  keys.press(['ControlLeft', 'Space'])
  // mods는 목록의 코드로만 계산한다.
  expect(sent.map((s) => (s.type === 'key' ? s.mods : -1))).toEqual([2, 2, 2, 0])
  // 원격에서 뗐으니 알고 있는 눌린 키도 없다. release는 그래도 보낸다.
  sent = []
  keys.release()
  expect(sent).toEqual([{ type: 'release' }])
})

test('release는 눌린 것이 없어도 보낸다', () => {
  new ScreenKeys(send, false).release()
  expect(sent).toEqual([{ type: 'release' }])
})

test('CapsLock은 Ctrl+Space로 보낸다(맥: keydown과 keyup 각각 한 번)', () => {
  const mac = new ScreenKeys(send, true)
  mac.down(key('CapsLock'))
  expect(sent).toHaveLength(4)
  expect(sent[1]).toEqual({ type: 'key', code: 'Space', down: true, mods: 2 })
  mac.up(key('CapsLock'))
  expect(sent).toHaveLength(8)
  expect(sent.some((s) => s.type === 'key' && s.code === 'CapsLock')).toBe(false)
})

test('CapsLock은 맥이 아니면 keydown만 센다', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('CapsLock'))
  keys.up(key('CapsLock'))
  expect(sent).toHaveLength(4)
})

test('code가 없거나 32자를 넘는 키는 보내지 않는다', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key(''))
  keys.up(key(''))
  keys.down(key('K'.repeat(33)))
  expect(sent).toEqual([])
  keys.down(key('K'.repeat(32)))
  expect(sent).toHaveLength(1)
})

// 칸은 (100,50)에서 시작하는 200×100.
const box = { left: 100, top: 50, width: 200, height: 100 }
const pe = (clientX: number, clientY: number, buttons = 0, timeStamp = 0) => ({ clientX, clientY, buttons, timeStamp })

test('칸 밖으로 끌면 0..1 가장자리에 붙인다', () => {
  const p = new ScreenPointer(send)
  p.move(pe(200, 100), box)
  p.move(pe(-50, 900, 1), box)
  p.move(pe(999, -9, 1), box)
  expect(sent).toEqual([
    { type: 'pointer', x: 0.5, y: 0.5, buttons: 0, clicks: 1 },
    { type: 'pointer', x: 0, y: 1, buttons: 1, clicks: 1 },
    { type: 'pointer', x: 1, y: 0, buttons: 1, clicks: 1 },
  ])
})

test('buttons는 왼쪽·오른쪽 두 비트만 보낸다', () => {
  const p = new ScreenPointer(send)
  p.move(pe(100, 50, 0b10111), box)
  expect(sent[0]).toMatchObject({ buttons: 3 })
})

test('크기가 0인 칸은 0으로 보낸다', () => {
  const p = new ScreenPointer(send)
  p.move(pe(5, 5), { left: 0, top: 0, width: 0, height: 0 })
  expect(sent).toEqual([{ type: 'pointer', x: 0, y: 0, buttons: 0, clicks: 1 }])
})

test('가까이 빠르게 같은 단추로 누르면 3까지 세고 다시 1로 돈다', () => {
  const p = new ScreenPointer(send)
  const counts = () => sent.map((s) => (s.type === 'pointer' ? s.clicks : 0))
  p.down(pe(150, 80, 1, 0), box)
  p.down(pe(152, 81, 1, 200), box)
  p.down(pe(152, 81, 1, 400), box)
  p.down(pe(152, 81, 1, 600), box)
  expect(counts()).toEqual([1, 2, 3, 1])
})

test('단추를 바꾸거나 멀리·늦게 누르면 다시 한 번 누르기로 센다', () => {
  const counts = (events: ReturnType<typeof pe>[]) => {
    sent = []
    const p = new ScreenPointer(send)
    for (const e of events) p.down(e, box)
    return sent.map((s) => (s.type === 'pointer' ? s.clicks : 0))
  }
  expect(counts([pe(150, 80, 1, 0), pe(150, 80, 2, 100)])).toEqual([1, 1])
  expect(counts([pe(150, 80, 1, 0), pe(160, 80, 1, 100)])).toEqual([1, 1])
  expect(counts([pe(150, 80, 1, 0), pe(150, 80, 1, 500)])).toEqual([1, 1])
  expect(counts([pe(150, 80, 1, 0), pe(150, 80, 1, 499)])).toEqual([1, 2])
})

test('이동은 눌러 둔 동안에도 누르기 횟수를 유지한다', () => {
  const p = new ScreenPointer(send)
  p.down(pe(150, 80, 1, 0), box)
  p.down(pe(150, 80, 1, 100), box)
  p.move(pe(160, 80, 1, 120), box)
  expect(sent[2]).toMatchObject({ clicks: 2 })
})

const wheel = (deltaX: number, deltaY: number, deltaMode = 0) => ({ deltaX, deltaY, deltaMode })

test('작은 휠 움직임을 모아 1px이 되면 보내고 나머지를 남긴다', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0, 0.4))
  p.wheel(wheel(0, 0.4))
  expect(sent).toEqual([])
  p.wheel(wheel(0, 0.4))
  expect(sent).toEqual([{ type: 'wheel', dx: 0, dy: 1 }])
  // 나머지 0.2에 0.8을 더하면 1.
  p.wheel(wheel(0, 0.8))
  expect(sent[1]).toEqual({ type: 'wheel', dx: 0, dy: 1 })
})

test('방향이 바뀌면 그 축의 나머지를 버린다', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0, 0.9))
  p.wheel(wheel(0, -0.9))
  expect(sent).toEqual([])
  p.wheel(wheel(0, -0.2))
  expect(sent).toEqual([{ type: 'wheel', dx: 0, dy: -1 }])
})

test('가로·세로 나머지는 따로 센다', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0.6, 0.6))
  p.wheel(wheel(0.6, -0.6))
  // x는 1.2로 1px, y는 방향이 바뀌어 -0.6만 남아 보내지 않는다.
  expect(sent).toEqual([{ type: 'wheel', dx: 1, dy: 0 }])
})

test('줄·쪽 단위는 16px, 400px로 바꾼다', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0, 3, 1))
  p.wheel(wheel(1, 0, 2))
  expect(sent).toEqual([
    { type: 'wheel', dx: 0, dy: 48 },
    { type: 'wheel', dx: 400, dy: 0 },
  ])
})

test('휠은 한 번에 ±2000을 넘지 않는다', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(-9000, 5000))
  expect(sent).toEqual([{ type: 'wheel', dx: -2000, dy: 2000 }])
})
