import { test, expect } from 'vitest'
import {
  badgePoint,
  imageSize,
  lastNumber,
  markFromDrag,
  moveMark,
  nextImageName,
  notesText,
} from '../src/agent/image-notes.js'

test('두 모서리의 순서와 화면 바깥으로 움직인 거리에 관계없이 표시를 이미지 안에 둔다', () => {
  const mark = markFromDrag({ x: 1.2, y: 0.75 }, { x: 0.5, y: 0.25 })
  expect(mark).toEqual({ kind: 'box', x: 0.5, y: 0.25, width: 0.5, height: 0.5 })
  expect(moveMark(mark, -1, 1)).toEqual({ ...mark, x: 0, y: 0.5 })
  const pin = markFromDrag({ x: 1, y: 0 }, { x: 0.999, y: 0.004 })
  expect(pin).toEqual({ kind: 'pin', x: 1, y: 0 })
  expect(badgePoint(pin, 100, 80, 10)).toEqual({ x: 90, y: 10 })
})
test('큰 이미지만 줄이고 메모 복사본은 기존 파일과 이름이 겹치지 않는다', () => {
  expect(imageSize(4000, 2000)).toEqual({ width: 2000, height: 1000 })
  expect(imageSize(600, 960)).toEqual({ width: 600, height: 960 })
  expect(nextImageName('시안-notes.png', [new File([], '시안-notes-2.png')])).toBe('시안-notes-3.png')
})
test('초안의 일반 목록과 메모 번호를 구분하고 복사할 때는 위치도 포함한다', () => {
  const notes = [{ number: 3, text: '확인\n필요', mark: markFromDrag({ x: 0.1, y: 0.25 }, { x: 0.3, y: 0.75 }) }]
  const text = notesText('시안.png', notes)
  expect(text).toContain('3. 확인 필요')
  expect(lastNumber('9. 목록\n' + text + '\n\n7. 목록')).toBe(3)
  expect(notesText('시안.png', notes, true)).toContain('[box x=10%, y=25%, width=20%, height=50%]')
})
