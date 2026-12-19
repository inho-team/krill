import { expect, test } from 'vitest'
import { parseTarget } from '../src/target.js'

test.each([
  ['@3', { by: 'ref', ref: 3 }],
  ['ref=12', { by: 'ref', ref: 12 }],
  ['loc=role:button[name=저장]', { by: 'role', role: 'button', name: '저장' }],
  ['loc=role:link', { by: 'role', role: 'link' }],
  ['loc=role:button[name="닫기 [x] \\"지금\\""]', { by: 'role', role: 'button', name: '닫기 [x] "지금"' }],
  ['loc=role:button[name=  두   칸 ]', { by: 'role', role: 'button', name: '두 칸' }],
  ['loc=css:#a > b[name=x]', { by: 'css', css: '#a > b[name=x]' }],
  ['text=저장했습니다', { by: 'text', text: '저장했습니다' }],
])('%s', (s, want) => expect(parseTarget(s)).toEqual(want))

test.each([
  '',
  '저장',
  '#id',
  'ref=',
  'ref=0',
  '@x',
  'loc=role:',
  'loc=role:button[name=]',
  'loc=role:button[label=a]',
  'loc=css: ',
  'text= ',
])('모르는 대상 %j은 쓰는 법을 알린다', (s) =>
  expect(() => parseTarget(s)).toThrow(
    expect.objectContaining({ code: 'bad_request', message: expect.stringContaining('loc=role:') }),
  ),
)
