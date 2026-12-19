import type { DeviceInput } from '@krill/protocol'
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
