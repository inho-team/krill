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

test('sends key positions, not characters, even in Korean input mode', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('KeyA', { key: 'ㅁ' }))
  keys.up(key('KeyA', { key: 'ㅁ' }))
  expect(sent).toEqual([
    { type: 'key', code: 'KeyA', down: true, mods: 0 },
    { type: 'key', code: 'KeyA', down: false, mods: 0 },
  ])
})

test('combines modifier key bits', () => {
  const keys = new ScreenKeys(send, true)
  keys.down(key('KeyC', { shiftKey: true, ctrlKey: true, altKey: true, metaKey: true }))
  expect(sent).toEqual([{ type: 'key', code: 'KeyC', down: true, mods: 15 }])
})

test('releasing Cmd on a Mac also releases letter keys whose release was not reported', () => {
  const keys = new ScreenKeys(send, true)
  keys.down(key('MetaLeft', { key: 'Meta', metaKey: true }))
  keys.down(key('KeyC', { metaKey: true }))
  keys.down(key('KeyV', { metaKey: true }))
  // The browser does not give keyup for KeyC and KeyV.
  keys.up(key('MetaLeft', { key: 'Meta' }))
  expect(sent.slice(3)).toEqual([
    { type: 'key', code: 'KeyC', down: false, mods: 0 },
    { type: 'key', code: 'KeyV', down: false, mods: 0 },
    { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
  ])
  // Already released, so release does not release them again, but the release message is sent.
  sent = []
  keys.release()
  expect(sent).toEqual([{ type: 'release' }])
})

test('off a Mac, releasing Meta does not touch other keys', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('KeyC'))
  keys.up(key('MetaLeft', { key: 'Meta' }))
  expect(sent).toHaveLength(2)
})

test('a shortcut button presses in order and releases in reverse', () => {
  const keys = new ScreenKeys(send, true)
  keys.press(['MetaLeft', 'Tab'])
  expect(sent).toEqual([
    { type: 'key', code: 'MetaLeft', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: true, mods: 8 },
    { type: 'key', code: 'Tab', down: false, mods: 8 },
    { type: 'key', code: 'MetaLeft', down: false, mods: 0 },
  ])
})

test('the shortcut list', () => {
  expect(SHORTCUTS).toEqual([
    { id: 'hangul', codes: ['ControlLeft', 'Space'] },
    { id: 'switchApp', codes: ['MetaLeft', 'Tab'] },
    { id: 'spotlight', codes: ['MetaLeft', 'Space'] },
    { id: 'missionControl', codes: ['ControlLeft', 'ArrowUp'] },
  ])
})

test('pressing a shortcut while holding modifiers does not put the state out of step', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('ControlLeft', { key: 'Control', ctrlKey: true }))
  sent = []
  keys.press(['ControlLeft', 'Space'])
  // mods is computed only from the listed codes.
  expect(sent.map((s) => (s.type === 'key' ? s.mods : -1))).toEqual([2, 2, 2, 0])
  // Released on the remote, so no pressed keys are known. release is sent anyway.
  sent = []
  keys.release()
  expect(sent).toEqual([{ type: 'release' }])
})

test('release is sent even with nothing pressed', () => {
  new ScreenKeys(send, false).release()
  expect(sent).toEqual([{ type: 'release' }])
})

test('CapsLock is sent as Ctrl+Space (Mac: once each for keydown and keyup)', () => {
  const mac = new ScreenKeys(send, true)
  mac.down(key('CapsLock'))
  expect(sent).toHaveLength(4)
  expect(sent[1]).toEqual({ type: 'key', code: 'Space', down: true, mods: 2 })
  mac.up(key('CapsLock'))
  expect(sent).toHaveLength(8)
  expect(sent.some((s) => s.type === 'key' && s.code === 'CapsLock')).toBe(false)
})

test('off a Mac, CapsLock counts only keydown', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key('CapsLock'))
  keys.up(key('CapsLock'))
  expect(sent).toHaveLength(4)
})

test('keys without a code or longer than 32 characters are not sent', () => {
  const keys = new ScreenKeys(send, false)
  keys.down(key(''))
  keys.up(key(''))
  keys.down(key('K'.repeat(33)))
  expect(sent).toEqual([])
  keys.down(key('K'.repeat(32)))
  expect(sent).toHaveLength(1)
})

// The pane is 200×100 starting at (100,50).
const box = { left: 100, top: 50, width: 200, height: 100 }
const pe = (clientX: number, clientY: number, buttons = 0, timeStamp = 0) => ({ clientX, clientY, buttons, timeStamp })

test('dragging out of the pane sticks to the 0..1 edge', () => {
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

test('buttons sends only the left and right bits', () => {
  const p = new ScreenPointer(send)
  p.move(pe(100, 50, 0b10111), box)
  expect(sent[0]).toMatchObject({ buttons: 3 })
})

test('a pane of size 0 sends 0', () => {
  const p = new ScreenPointer(send)
  p.move(pe(5, 5), { left: 0, top: 0, width: 0, height: 0 })
  expect(sent).toEqual([{ type: 'pointer', x: 0, y: 0, buttons: 0, clicks: 1 }])
})

test('quick nearby presses of the same button count to 3 and wrap to 1', () => {
  const p = new ScreenPointer(send)
  const counts = () => sent.map((s) => (s.type === 'pointer' ? s.clicks : 0))
  p.down(pe(150, 80, 1, 0), box)
  p.down(pe(152, 81, 1, 200), box)
  p.down(pe(152, 81, 1, 400), box)
  p.down(pe(152, 81, 1, 600), box)
  expect(counts()).toEqual([1, 2, 3, 1])
})

test('changing the button, or pressing far away or late, counts as a single press again', () => {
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

test('moves keep the press count while held', () => {
  const p = new ScreenPointer(send)
  p.down(pe(150, 80, 1, 0), box)
  p.down(pe(150, 80, 1, 100), box)
  p.move(pe(160, 80, 1, 120), box)
  expect(sent[2]).toMatchObject({ clicks: 2 })
})

const wheel = (deltaX: number, deltaY: number, deltaMode = 0) => ({ deltaX, deltaY, deltaMode })

test('gathers small wheel movements, sends at 1px and keeps the remainder', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0, 0.4))
  p.wheel(wheel(0, 0.4))
  expect(sent).toEqual([])
  p.wheel(wheel(0, 0.4))
  expect(sent).toEqual([{ type: 'wheel', dx: 0, dy: 1 }])
  // The remainder 0.2 plus 0.8 makes 1.
  p.wheel(wheel(0, 0.8))
  expect(sent[1]).toEqual({ type: 'wheel', dx: 0, dy: 1 })
})

test('a change of direction discards the remainder of that axis', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0, 0.9))
  p.wheel(wheel(0, -0.9))
  expect(sent).toEqual([])
  p.wheel(wheel(0, -0.2))
  expect(sent).toEqual([{ type: 'wheel', dx: 0, dy: -1 }])
})

test('horizontal and vertical remainders count separately', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0.6, 0.6))
  p.wheel(wheel(0.6, -0.6))
  // x is 1.2, so 1px; y changed direction and only -0.6 remains, so it is not sent.
  expect(sent).toEqual([{ type: 'wheel', dx: 1, dy: 0 }])
})

test('converts line and page units at 16px and 400px', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(0, 3, 1))
  p.wheel(wheel(1, 0, 2))
  expect(sent).toEqual([
    { type: 'wheel', dx: 0, dy: 48 },
    { type: 'wheel', dx: 400, dy: 0 },
  ])
})

test('the wheel never exceeds ±2000 at once', () => {
  const p = new ScreenPointer(send)
  p.wheel(wheel(-9000, 5000))
  expect(sent).toEqual([{ type: 'wheel', dx: -2000, dy: 2000 }])
})
