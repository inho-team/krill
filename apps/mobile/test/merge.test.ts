import { expect, test } from 'vitest'
import { lostLines, merge3 } from '../src/state/merge'

const base = 'a\nb\nc\nd\ne\nf\ng\n'

test('서로 다른 곳을 고쳤으면 합치고 누가 더한 줄인지 남긴다', () => {
  const mine = 'a\nB\nc\nd\ne\nf\ng\n'
  const theirs = 'a\nb\nc\nd\ne\nf\nG\nh\n'
  const m = merge3(base, mine, theirs)
  if (!m.ok) throw new Error('합쳐져야 한다')
  expect(m.text).toBe('a\nB\nc\nd\ne\nf\nG\nh\n')
  expect(m.lines.filter((l) => l.by).map((l) => `${l.by}:${l.text}`)).toEqual(['mine:B', 'theirs:G', 'theirs:h'])
  expect(m.removed).toEqual({ mine: 1, theirs: 1 })
})

test('같은 곳을 다르게 고쳤거나 맞닿으면 합치지 않는다', () => {
  expect(merge3(base, 'a\nB\nc\nd\ne\nf\ng\n', 'a\nX\nc\nd\ne\nf\ng\n')).toEqual({ ok: false })
  // 바로 이웃한 줄도 git처럼 충돌로 본다.
  expect(merge3(base, 'a\nB\nc\nd\ne\nf\ng\n', 'a\nb\nC\nd\ne\nf\ng\n')).toEqual({ ok: false })
  expect(merge3(base, 'a\nnew\nb\nc\nd\ne\nf\ng\n', 'a\nother\nb\nc\nd\ne\nf\ng\n')).toEqual({ ok: false })
})

test('두 쪽이 똑같이 고친 곳은 한 번만 넣는다', () => {
  const both = 'a\nB\nc\nd\ne\nf\ng\n'
  const m = merge3(base, both, both.replace('f', 'F'))
  expect(m.ok && m.text).toBe('a\nB\nc\nd\ne\nF\ng\n')
})

test('한쪽만 고쳤으면 그쪽 글이 된다', () => {
  const mine = 'first\na\nb\nc\nd\ne\nf\n'
  expect([merge3(base, mine, base), merge3(base, base, mine)].map((m) => m.ok && m.text)).toEqual([mine, mine])
  expect(merge3('', 'x\n', '')).toMatchObject({ ok: true, text: 'x\n' })
})

test('끝의 줄 바꿈은 바꾼 쪽을 따른다', () => {
  expect(merge3('a\nb\nc', 'A\nb\nc\n', 'a\nb\nc')).toMatchObject({ text: 'A\nb\nc\n' })
  expect(merge3('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nc')).toMatchObject({ text: 'A\nb\nc' })
})

test('덮어쓰면 사라지는 줄을 적는다', () => {
  expect(lostLines(base, 'a\nb\nc\nd\ne\nf\nG\nh\n')).toEqual(['G', 'h'])
})
