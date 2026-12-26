import { expect, test } from 'vitest'
import { answerParts } from '../src/answer-parts.js'

const V = '::orca-visual{file="a.html" title="Latency"}'

test('splits visual lines in place', () => {
  expect(answerParts(`before\n\n${V}\n\nafter`)).toEqual([
    { kind: 'text', text: 'before\n\n' },
    { kind: 'visual', file: 'a.html', title: 'Latency' },
    { kind: 'text', text: '\nafter' },
  ])
})

test('creates nothing without a visual', () => expect(answerParts('plain text')).toBeUndefined())

test('without a title there is no title', () =>
  expect(answerParts('::orca-visual{file="a.html"}')).toEqual([{ kind: 'visual', file: 'a.html' }]))

test.each(['```\n' + V + '\n```', '~~~~\n```\n' + V + '\n~~~~', '```html\n' + V])('code block is text', (t) =>
  expect(answerParts(t)).toBeUndefined(),
)

test.each(['::orca-visual{file="../a.html"}\nend', '::orca-visual{title="x"}\nend', `text ${V}\nend`])(
  'a malformed line is text',
  (t) => expect(answerParts(t)).toBeUndefined(),
)

test('over from the ninth on', () => {
  const parts = answerParts(Array(9).fill(V).join('\n'))!
  expect(parts).toHaveLength(9)
  expect(parts.filter((p) => p.kind === 'visual' && p.over)).toHaveLength(1)
  expect(parts[8]).toMatchObject({ over: true })
})

test('the last line still being written', () =>
  expect(answerParts('before\n::orca-vis')).toEqual([
    { kind: 'text', text: 'before\n' },
    { kind: 'text', text: '::orca-vis', pending: true },
  ]))

test('CRLF', () => expect(answerParts(`before\r\n${V}\r\nafter`)?.[1]).toMatchObject({ file: 'a.html' }))
