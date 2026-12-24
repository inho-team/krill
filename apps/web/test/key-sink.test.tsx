import type { DeviceInput } from '@pitter/protocol'
import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { KeySink } from '../src/device/KeySink.js'

function rig(live = true, textMax?: number) {
  const sent: DeviceInput[] = []
  render(<KeySink live={live} label="입력" onInput={(m) => sent.push(m)} {...(textMax ? { textMax } : {})} />)
  const box = screen.getByLabelText('입력') as HTMLTextAreaElement
  const paste = (text: string) => {
    const e = createEvent.paste(box, { clipboardData: { getData: () => text } })
    fireEvent(box, e)
    return e
  }
  return { sent, box, paste }
}

test('붙여 넣은 글을 한 번에 보낸다', () => {
  const { sent, box, paste } = rig()
  expect(paste('첫 줄\n둘째 줄').defaultPrevented).toBe(true)
  expect(sent).toEqual([{ type: 'text', text: '첫 줄\n둘째 줄' }])
  expect(box.value).toBe('')
})

test('긴 글은 받는 쪽의 한도로 나눠 빠짐없이 보낸다', () => {
  const { sent, paste } = rig(true, 100)
  const long = '가😀'.repeat(200)
  paste(long)
  expect(sent.every((m) => m.type === 'text' && m.text.length <= 100 && encodeURI(m.text) !== '')).toBe(true)
  expect(sent.map((m) => (m.type === 'text' ? m.text : '')).join('')).toBe(long)
})

test('조작할 수 없을 때는 보내지 않는다', () => {
  const { sent, paste } = rig(false)
  paste('글')
  expect(sent).toEqual([])
})

/** 폰 자판이 칸을 고치는 일 하나: beforeinput이 막히지 않으면 칸이 바뀌고 input이 온다. */
function edit(box: HTMLTextAreaElement, inputType: string, data: string | null) {
  const init = { inputType, data, bubbles: true, cancelable: true }
  if (!box.dispatchEvent(new InputEvent('beforeinput', init))) return
  const value = inputType === 'deleteContentBackward' ? box.value.slice(0, -1) : box.value + data
  fireEvent.input(box, { target: { value }, inputType, data })
}
/** 받는 쪽에 남는 글. */
const typed = (sent: DeviceInput[]) =>
  sent.reduce(
    (s, m) => (m.type === 'text' ? s + m.text : m.type === 'key' && m.key === 'backspace' ? s.slice(0, -1) : s),
    '',
  )

test('iOS 자판의 한글은 앞 글자를 고쳐 쓰므로 완성된 글자로 들어간다', () => {
  const { sent, box } = rig()
  const jamo = (key: string, whole: string, replace: boolean) => {
    fireEvent.keyDown(box, { key })
    if (replace) edit(box, 'deleteContentBackward', null)
    edit(box, 'insertText', whole)
  }
  jamo('ㅎ', 'ㅎ', false)
  jamo('ㅏ', '하', true)
  jamo('ㄴ', '한', true)
  jamo('ㄱ', 'ㄱ', false)
  jamo('ㅡ', '그', true)
  jamo('ㄹ', '글', true)
  expect(typed(sent)).toBe('한글')
  // 조합을 지우면 자모 하나만 지워진다.
  fireEvent.keyDown(box, { key: 'Backspace' })
  edit(box, 'deleteContentBackward', null)
  edit(box, 'insertText', '그')
  expect(typed(sent)).toBe('한그')
  // 영문과 줄바꿈이 섞여도 앞 글자를 잘못 지우지 않는다.
  fireEvent.keyDown(box, { key: 'a' })
  fireEvent.keyDown(box, { key: 'Backspace' })
  expect(typed(sent)).toBe('한그')
  fireEvent.keyDown(box, { key: 'Enter' })
  jamo('ㅎ', 'ㅎ', false)
  expect(sent.slice(-2)).toEqual([
    { type: 'key', key: 'enter' },
    { type: 'text', text: 'ㅎ' },
  ])
})

test('칸이 비어 있어도 지우기는 간다', () => {
  const { sent, box } = rig()
  fireEvent.keyDown(box, { key: 'Backspace' })
  expect(sent).toEqual([{ type: 'key', key: 'backspace' }])
  // keydown에 이름을 주지 않는 Android 자판.
  fireEvent.keyDown(box, { key: 'Unidentified' })
  edit(box, 'deleteContentBackward', null)
  expect(sent).toHaveLength(2)
})

test('자판이 낱말을 바꿔 넣으면 바뀐 만큼만 고친다', () => {
  const { sent, box } = rig()
  for (const c of '안넝') edit(box, 'insertText', c)
  fireEvent.input(box, { target: { value: box.value.replace('안넝', '안녕') }, inputType: 'insertReplacementText' })
  expect(typed(sent)).toBe('안녕')
})
