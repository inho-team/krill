import type { DeviceInput } from '@pitter/protocol'
import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { KeySink } from '../src/device/KeySink.js'

function rig(live = true, textMax?: number) {
  const sent: DeviceInput[] = []
  render(<KeySink live={live} label="Input" onInput={(m) => sent.push(m)} {...(textMax ? { textMax } : {})} />)
  const box = screen.getByLabelText('Input') as HTMLTextAreaElement
  const paste = (text: string) => {
    const e = createEvent.paste(box, { clipboardData: { getData: () => text } })
    fireEvent(box, e)
    return e
  }
  return { sent, box, paste }
}

test('sends pasted text at once', () => {
  const { sent, box, paste } = rig()
  expect(paste('first line\nsecond line').defaultPrevented).toBe(true)
  expect(sent).toEqual([{ type: 'text', text: 'first line\nsecond line' }])
  expect(box.value).toBe('')
})

test('splits long text by the limit of the receiver and sends all of it', () => {
  const { sent, paste } = rig(true, 100)
  const long = '가😀'.repeat(200)
  paste(long)
  expect(sent.every((m) => m.type === 'text' && m.text.length <= 100 && encodeURI(m.text) !== '')).toBe(true)
  expect(sent.map((m) => (m.type === 'text' ? m.text : '')).join('')).toBe(long)
})

test('sends nothing while it cannot be operated', () => {
  const { sent, paste } = rig(false)
  paste('글')
  expect(sent).toEqual([])
})

/** One edit of the field by a phone keyboard: if beforeinput is not blocked, the field changes and input arrives. */
function edit(box: HTMLTextAreaElement, inputType: string, data: string | null) {
  const init = { inputType, data, bubbles: true, cancelable: true }
  if (!box.dispatchEvent(new InputEvent('beforeinput', init))) return
  const value = inputType === 'deleteContentBackward' ? box.value.slice(0, -1) : box.value + data
  fireEvent.input(box, { target: { value }, inputType, data })
}
/** The text left on the receiving side. */
const typed = (sent: DeviceInput[]) =>
  sent.reduce(
    (s, m) => (m.type === 'text' ? s + m.text : m.type === 'key' && m.key === 'backspace' ? s.slice(0, -1) : s),
    '',
  )

test('Hangul from the iOS keyboard rewrites the previous character, so it arrives as completed syllables', () => {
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
  // Deleting a composition removes only one jamo.
  fireEvent.keyDown(box, { key: 'Backspace' })
  edit(box, 'deleteContentBackward', null)
  edit(box, 'insertText', '그')
  expect(typed(sent)).toBe('한그')
  // Mixed Latin letters and line breaks do not make it delete the previous character wrongly.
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

test('deletion goes through even when the field is empty', () => {
  const { sent, box } = rig()
  fireEvent.keyDown(box, { key: 'Backspace' })
  expect(sent).toEqual([{ type: 'key', key: 'backspace' }])
  // An Android keyboard that gives no name in keydown.
  fireEvent.keyDown(box, { key: 'Unidentified' })
  edit(box, 'deleteContentBackward', null)
  expect(sent).toHaveLength(2)
})

test('when the keyboard replaces a word, only the changed part is edited', () => {
  const { sent, box } = rig()
  for (const c of '안넝') edit(box, 'insertText', c)
  fireEvent.input(box, { target: { value: box.value.replace('안넝', '안녕') }, inputType: 'insertReplacementText' })
  expect(typed(sent)).toBe('안녕')
})
