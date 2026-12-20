import { expect, test } from 'vitest'
import { answerParts } from '../src/answer-parts.js'

const V = '::orca-visual{file="a.html" title="지연 시간"}'

test('그림 줄을 자리대로 나눈다', () => {
  expect(answerParts(`앞\n\n${V}\n\n뒤`)).toEqual([
    { kind: 'text', text: '앞\n\n' },
    { kind: 'visual', file: 'a.html', title: '지연 시간' },
    { kind: 'text', text: '\n뒤' },
  ])
})

test('그림이 없으면 만들지 않는다', () => expect(answerParts('그냥 글')).toBeUndefined())

test('제목이 없으면 title이 없다', () =>
  expect(answerParts('::orca-visual{file="a.html"}')).toEqual([{ kind: 'visual', file: 'a.html' }]))

test.each(['```\n' + V + '\n```', '~~~~\n```\n' + V + '\n~~~~', '```html\n' + V])('코드 블록 안은 글이다', (t) =>
  expect(answerParts(t)).toBeUndefined(),
)

test.each(['::orca-visual{file="../a.html"}\n끝', '::orca-visual{title="x"}\n끝', `글 ${V}\n끝`])(
  '틀린 줄은 글이다',
  (t) => expect(answerParts(t)).toBeUndefined(),
)

test('아홉째부터 over', () => {
  const parts = answerParts(Array(9).fill(V).join('\n'))!
  expect(parts).toHaveLength(9)
  expect(parts.filter((p) => p.kind === 'visual' && p.over)).toHaveLength(1)
  expect(parts[8]).toMatchObject({ over: true })
})

test('쓰이는 중인 마지막 줄', () =>
  expect(answerParts('앞\n::orca-vis')).toEqual([
    { kind: 'text', text: '앞\n' },
    { kind: 'text', text: '::orca-vis', pending: true },
  ]))

test('CRLF', () => expect(answerParts(`앞\r\n${V}\r\n뒤`)?.[1]).toMatchObject({ file: 'a.html' }))
