import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { addPicked, heldId, type Picked } from '../src/state/attach'

const file = (key: string, size?: number): Picked => ({
  key,
  uri: `file:///${key}`,
  name: key,
  ...(size === undefined ? {} : { size }),
})

test('한도 안의 파일은 더하고, 크기를 모르는 파일도 받는다', () => {
  expect(addPicked([file('a', 10)], [file('b'), file('c', 20)])).toEqual({
    picked: [file('a', 10), file('b'), file('c', 20)],
  })
})

test('하나가 50MB를 넘으면 그 파일만 뺀다', () => {
  const r = addPicked([], [file('big', ATTACH_MAX_BYTES + 1), file('ok', 5)])
  expect(r.picked.map((p) => p.key)).toEqual(['ok'])
  expect(r.refused).toBe('size')
})

test('모두 합쳐 64MB를 넘기는 파일부터 뺀다', () => {
  const half = ATTACH_MAX_TOTAL_BYTES / 2
  const r = addPicked([file('a', half)], [file('b', half), file('c', 1)])
  expect(r.picked.map((p) => p.key)).toEqual(['a', 'b'])
  expect(r.refused).toBe('total')
})

test('스무 개를 넘으면 더 받지 않는다', () => {
  const full = Array.from({ length: ATTACH_MAX_FILES }, (_, i) => file(`f${i}`, 1))
  const r = addPicked(full, [file('more', 1)])
  expect(r.picked).toHaveLength(ATTACH_MAX_FILES)
  expect(r.refused).toBe('count')
})

test('올린 답에서 id를 꺼내고, 거절이면 서버의 까닭을 준다', () => {
  expect(heldId(200, '{"id":"abc"}')).toEqual({ id: 'abc' })
  expect(heldId(413, '{"code":"bad_request","message":"파일 하나는 50MB까지다."}')).toEqual({
    why: '파일 하나는 50MB까지다.',
  })
  expect(heldId(200, '<html>')).toEqual({ why: '' })
  expect(heldId(200, '{"id":1}')).toEqual({ why: '' })
})
