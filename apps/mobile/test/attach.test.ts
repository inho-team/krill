import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { addPicked, heldId, type Picked } from '../src/state/attach'

const file = (key: string, size?: number): Picked => ({
  key,
  uri: `file:///${key}`,
  name: key,
  ...(size === undefined ? {} : { size }),
})

test('adds files within the limits and also accepts files of unknown size', () => {
  expect(addPicked([file('a', 10)], [file('b'), file('c', 20)])).toEqual({
    picked: [file('a', 10), file('b'), file('c', 20)],
  })
})

test('leaves out only the file that is over 50MB', () => {
  const r = addPicked([], [file('big', ATTACH_MAX_BYTES + 1), file('ok', 5)])
  expect(r.picked.map((p) => p.key)).toEqual(['ok'])
  expect(r.refused).toBe('size')
})

test('leaves out files from the one that takes the total over 64MB', () => {
  const half = ATTACH_MAX_TOTAL_BYTES / 2
  const r = addPicked([file('a', half)], [file('b', half), file('c', 1)])
  expect(r.picked.map((p) => p.key)).toEqual(['a', 'b'])
  expect(r.refused).toBe('total')
})

test('accepts no more than twenty', () => {
  const full = Array.from({ length: ATTACH_MAX_FILES }, (_, i) => file(`f${i}`, 1))
  const r = addPicked(full, [file('more', 1)])
  expect(r.picked).toHaveLength(ATTACH_MAX_FILES)
  expect(r.refused).toBe('count')
})

test("takes the id from the upload reply, or gives the server's reason on refusal", () => {
  expect(heldId(200, '{"id":"abc"}')).toEqual({ id: 'abc' })
  expect(heldId(413, '{"code":"bad_request","message":"One file can be up to 50MB."}')).toEqual({
    why: 'One file can be up to 50MB.',
  })
  expect(heldId(200, '<html>')).toEqual({ why: '' })
  expect(heldId(200, '{"id":1}')).toEqual({ why: '' })
})
