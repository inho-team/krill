import { expect, test } from 'vitest'
import { lostLines, merge3 } from '../src/state/merge'

const base = 'a\nb\nc\nd\ne\nf\ng\n'

test('merges edits in different places and records who added each line', () => {
  const mine = 'a\nB\nc\nd\ne\nf\ng\n'
  const theirs = 'a\nb\nc\nd\ne\nf\nG\nh\n'
  const m = merge3(base, mine, theirs)
  if (!m.ok) throw new Error('should have merged')
  expect(m.text).toBe('a\nB\nc\nd\ne\nf\nG\nh\n')
  expect(m.lines.filter((l) => l.by).map((l) => `${l.by}:${l.text}`)).toEqual(['mine:B', 'theirs:G', 'theirs:h'])
  expect(m.removed).toEqual({ mine: 1, theirs: 1 })
})

test('does not merge when the same place was edited differently or the edits touch', () => {
  expect(merge3(base, 'a\nB\nc\nd\ne\nf\ng\n', 'a\nX\nc\nd\ne\nf\ng\n')).toEqual({ ok: false })
  // Adjacent lines also count as a conflict, as in git.
  expect(merge3(base, 'a\nB\nc\nd\ne\nf\ng\n', 'a\nb\nC\nd\ne\nf\ng\n')).toEqual({ ok: false })
  expect(merge3(base, 'a\nnew\nb\nc\nd\ne\nf\ng\n', 'a\nother\nb\nc\nd\ne\nf\ng\n')).toEqual({ ok: false })
})

test('inserts a place that both sides edited identically only once', () => {
  const both = 'a\nB\nc\nd\ne\nf\ng\n'
  const m = merge3(base, both, both.replace('f', 'F'))
  expect(m.ok && m.text).toBe('a\nB\nc\nd\ne\nF\ng\n')
})

test("if only one side edited, the result is that side's text", () => {
  const mine = 'first\na\nb\nc\nd\ne\nf\n'
  expect([merge3(base, mine, base), merge3(base, base, mine)].map((m) => m.ok && m.text)).toEqual([mine, mine])
  expect(merge3('', 'x\n', '')).toMatchObject({ ok: true, text: 'x\n' })
})

test('the newline at the end follows the side that changed it', () => {
  expect(merge3('a\nb\nc', 'A\nb\nc\n', 'a\nb\nc')).toMatchObject({ text: 'A\nb\nc\n' })
  expect(merge3('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nc')).toMatchObject({ text: 'A\nb\nc' })
})

test('lists the lines that overwriting would lose', () => {
  expect(lostLines(base, 'a\nb\nc\nd\ne\nf\nG\nh\n')).toEqual(['G', 'h'])
})
