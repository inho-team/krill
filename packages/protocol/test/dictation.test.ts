import { expect, test } from 'vitest'
import { spaceDictation } from '../src/index.js'

test.each([
  ['', '안녕', '', '안녕'],
  ['오늘은', '맑다', '', ' 맑다'],
  ['오늘은 ', '맑다', '그리고', '맑다 '],
  ['맑다', '.', '', '.'],
  ['말했다(', '정말', ')', '정말'],
  ['今日は', '晴れ', 'です', '晴れ'],
  ['say "', 'hi', '" now', 'hi'],
  ["don't", 'go', '', ' go'],
])('after %j, %j before %j gives %j', (before, said, after, want) =>
  expect(spaceDictation(before, said, after)).toBe(want),
)
