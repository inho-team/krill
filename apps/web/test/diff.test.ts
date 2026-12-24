import { expect, test } from 'vitest'
import { diffLines, foldDiff, takeParts, splitRows } from '../src/git/diff.js'

const text = (lines: string[]) => lines.map((l) => `${l}\n`).join('')
/** 비교 결과로 양쪽을 되살리고 줄 번호가 맞는지 본다. */
const check = (before: string[], after: string[]) => {
  const d = diffLines(text(before), text(after))
  expect(d.filter((l) => l.kind !== '+').map((l) => l.text)).toEqual(before)
  expect(d.filter((l) => l.kind !== '-').map((l) => l.text)).toEqual(after)
  expect(d.flatMap((l) => l.old ?? [])).toEqual(before.map((_, i) => i + 1))
  expect(d.flatMap((l) => l.new ?? [])).toEqual(after.map((_, i) => i + 1))
  return d
}

test('바뀐 줄과 양쪽 줄 번호를 준다', () => {
  expect(diffLines('a\nb\nc\n', 'a\nx\nc\n')).toEqual([
    { kind: ' ', text: 'a', old: 1, new: 1 },
    { kind: '-', text: 'b', old: 2 },
    { kind: '+', text: 'x', new: 2 },
    { kind: ' ', text: 'c', old: 3, new: 3 },
  ])
  expect(diffLines('', 'n\n')).toEqual([{ kind: '+', text: 'n', new: 1 }])
})

test('무작위로 고친 줄도 양쪽을 그대로 되살린다', () => {
  let seed = 7
  const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  for (let round = 0; round < 60; round++) {
    const before = Array.from({ length: rand(40) }, () => `l${rand(12)}`)
    const after = before.flatMap((l) => (rand(5) === 0 ? [] : rand(5) === 0 ? [l, `n${rand(9)}`] : [l]))
    check(before, after)
  }
})

test('큰 파일에서도 바뀐 곳만 바뀐 것으로 본다', () => {
  const before = Array.from({ length: 12_000 }, (_, i) => (i % 3 ? `line ${i}` : '}'))
  const after = [...before]
  after[10] = 'changed near the top'
  after.splice(6000, 0, 'inserted', '}')
  after[11_990] = 'changed near the end'
  const started = performance.now()
  const d = check(before, after)
  expect(d.filter((l) => l.kind !== ' ').length).toBeLessThanOrEqual(8)
  expect(performance.now() - started).toBeLessThan(3000)
})

test('기준으로 삼을 줄이 없는 큰 파일은 전체를 바꾼 것으로 본다', () => {
  check(
    Array.from({ length: 1500 }, () => 'a'),
    Array.from({ length: 1500 }, () => 'b'),
  )
})

test('바뀐 곳 주변만 보이고 나머지는 접는다', () => {
  const before = Array.from({ length: 30 }, (_, i) => `l${i}`)
  const after = before.with(10, 'x')
  expect(foldDiff(diffLines(text(before), text(after)))).toEqual([
    { from: 0, count: 7, folded: true },
    { from: 7, count: 8, folded: false },
    { from: 15, count: 16, folded: true },
  ])
  // 한 줄만 남으면 접지 않는다.
  expect(foldDiff(diffLines('a\nb\nc\nd\ne\n', 'a\nb\nc\nd\nx\n'))).toEqual([{ from: 0, count: 6, folded: false }])
})

test('많은 줄은 나눠 보이고, 딱 맞으면 더 보기가 없다', () => {
  const part = { from: 0, count: 10, folded: false }
  expect(takeParts([part], 10)).toEqual({ parts: [part], more: false })
  expect(takeParts([part], 4)).toEqual({ parts: [{ ...part, count: 4 }], more: true })
  const fold = { from: 10, count: 5, folded: true }
  expect(takeParts([part, fold], 20)).toEqual({ parts: [part, fold], more: false })
})

test('좌우 비교에서 길이가 다른 변경 구간 뒤의 공통 줄은 다시 맞춘다', () => {
  const rows = splitRows(check(['a', 'b', 'c', 'd'], ['x', 'c', 'y', 'z']))
  expect(rows.map((r) => [r.old?.old, r.new?.new])).toEqual([
    [1, 1],
    [2, undefined],
    [3, 2],
    [4, 3],
    [undefined, 4],
  ])
  expect(rows[2]).toEqual({ old: { old: 3, kind: ' ', text: 'c' }, new: { new: 2, kind: ' ', text: 'c' } })
})
