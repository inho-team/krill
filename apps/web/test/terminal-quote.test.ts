import { expect, test } from 'vitest'
import { terminalQuote } from '../src/terminal/terminal-quote.js'
test('선택한 본문 안의 백틱과 모든 줄을 터미널 제목 아래에 인용한다', () => {
  expect(terminalQuote('셸', '  한글\r\n\r\n```\u2028다음\u2029끝  ')).toEqual({
    quote: '> 셸\n> ````\n>   한글\n>\n> ```\n> 다음\n> 끝\n> ````\n\n',
    removed: 0,
  })
})
test('숨은 문자를 지운 뒤에도 코드가 인용 밖으로 나가지 않으며 이모지와 한글은 보존한다', () => {
  expect(terminalQuote('셸\u202e', '`\u200b``\u{E0061} 👩‍💻 한글')).toEqual({
    quote: '> 셸\n> ````\n> ``` 👩‍💻 한글\n> ````\n\n',
    removed: 3,
  })
  expect(terminalQuote('', '\u200b\u2066')).toEqual({ quote: '', removed: 2 })
})
